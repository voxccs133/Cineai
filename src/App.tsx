import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { CancelGenerationModal } from './components/CancelGenerationModal';
import {
  CinemaPlayer,
  type PlayerImageState,
} from './components/CinemaPlayer';
import {
  GeneratingOverlay,
  type SceneGenState,
} from './components/GeneratingOverlay';
import { HomeView, type StudioTab } from './components/HomeView';
import type {
  AspectRatioFormat,
  StudioSettings,
  VideoProject,
  VisualStyleId,
} from './types/story';
import { downloadToLocalBlob } from './utils/aiHorde';
import { HordeQueueWorker } from './utils/hordeWorker';
import {
  deleteGenerationJob,
  deleteProjectImagesFromDb,
  loadPendingGenerationJobs,
  loadProjectImagesFromDb,
  saveGenerationJob,
  saveSceneImageToDb,
  type GenerationJobRecord,
} from './utils/imageDb';
import { parseScriptLocally } from './utils/localScriptParser';
import {
  notifyMovieComplete,
  requestMovieNotificationPermission,
} from './utils/notifications';
import {
  DEFAULT_STUDIO_SETTINGS,
  loadProjectHistory,
  loadStudioSettings,
  removeProjectFromHistory,
  saveProjectToHistory,
  saveStudioSettings,
} from './utils/storage';
import { useScreenWakeLock } from './utils/wakeLock';

const STREAMING_START_SCENES = 2;
const MAX_CONCURRENCY = 2;

function toPlayerStates(
  map: Record<number, SceneGenState>,
  total: number,
  convertPendingToError = false
): Record<number, PlayerImageState> {
  const out: Record<number, PlayerImageState> = {};
  for (let i = 0; i < total; i++) {
    const st = map[i];
    if (st === 'loaded') {
      out[i] = 'loaded';
    } else if (st === 'error') {
      out[i] = 'error';
    } else {
      out[i] = convertPendingToError ? 'error' : 'loading';
    }
  }
  return out;
}

interface ActiveSessionState {
  project: VideoProject;
  sceneUrls: Record<number, string>;
  imageStates: Record<number, PlayerImageState>;
  autoOpenExport: boolean;
}

interface ActiveRunSnapshot {
  project: VideoProject;
  localUrls: Record<number, string>;
  remoteUrls: Record<number, string>;
  states: Record<number, SceneGenState>;
  loadedCount: number;
  failedCount: number;
  totalScenes: number;
}

interface CancelPromptState {
  project?: VideoProject;
  sceneUrls: Record<number, string>;
  sceneStateMap: Record<number, SceneGenState>;
  loadedCount: number;
  totalScenes: number;
  wasInPlayer: boolean;
}

export default function App() {
  const abortControllerRef = useRef<AbortController | null>(null);
  const workerRef = useRef<HordeQueueWorker | null>(null);
  const runSnapshotRef = useRef<ActiveRunSnapshot | null>(null);
  const runTokenRef = useRef(0);
  const playerOpenedRef = useRef(false);
  const activeProjectIdRef = useRef<string | null>(null);

  const [activeTab, setActiveTab] = useState<StudioTab>('create');
  const [settings, setSettings] = useState<StudioSettings>(DEFAULT_STUDIO_SETTINGS);
  const [titleHint, setTitleHint] = useState('');
  const [script, setScript] = useState('');
  const [styleId, setStyleId] = useState<VisualStyleId>(
    'documental-cinematografico'
  );
  const [aspectRatio, setAspectRatio] = useState<AspectRatioFormat>('16:9');
  const [error, setError] = useState<string | null>(null);

  const [history, setHistory] = useState<VideoProject[]>([]);
  const [pendingJob, setPendingJob] = useState<GenerationJobRecord | null>(null);
  const [activeSession, setActiveSession] = useState<ActiveSessionState | null>(null);
  const [cancelPrompt, setCancelPrompt] = useState<CancelPromptState | null>(null);

  const [bgGen, setBgGen] = useState<{
    active: boolean;
    detail?: string;
  }>({ active: false });

  const [generating, setGenerating] = useState<{
    stage: 'script' | 'images';
    styleId: VisualStyleId;
    aspectRatio: AspectRatioFormat;
    project?: VideoProject;
    sceneUrls: Record<number, string>;
    sceneStateMap: Record<number, SceneGenState>;
    loadedCount: number;
    failedCount: number;
    totalScenes: number;
    statusDetail?: string;
  } | null>(null);

  // Keep screen awake during foreground or background generation
  useScreenWakeLock(Boolean(generating) || bgGen.active);

  const refreshPendingJob = useCallback(async () => {
    const jobs = await loadPendingGenerationJobs();
    const unfinished = jobs.find(
      (j) =>
        j.estado === 'generando' &&
        j.completedIndices.length + j.failedIndices.length < j.totalScenes
    );
    setPendingJob(unfinished ?? null);
  }, []);

  useEffect(() => {
    const loadedSettings = loadStudioSettings();
    setSettings(loadedSettings);
    setAspectRatio(loadedSettings.defaultAspectRatio);
    setHistory(loadProjectHistory());
    void refreshPendingJob();

    return () => {
      workerRef.current?.stop();
      abortControllerRef.current?.abort();
    };
  }, [refreshPendingJob]);

  const stopActiveExecution = useCallback(() => {
    runTokenRef.current += 1;
    workerRef.current?.stop();
    workerRef.current = null;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
  }, []);

  const handleUpdateSettings = useCallback((next: StudioSettings) => {
    setSettings(next);
    saveStudioSettings(next);
  }, []);

  const buildCompletedAndFailed = (
    states: Record<number, SceneGenState>,
    total: number
  ) => {
    const completedIndices: number[] = [];
    const failedIndices: number[] = [];
    for (let i = 0; i < total; i++) {
      if (states[i] === 'loaded') completedIndices.push(i);
      else if (states[i] === 'error') failedIndices.push(i);
    }
    return { completedIndices, failedIndices };
  };

  /**
   * Runs the strict max-2-concurrency AI Horde queue inside an inline Blob Web Worker:
   * - Saves scene-by-scene progress to IndexedDB with estado: "generando" for crash recovery.
   * - Auto-opens CinemaPlayer once scenes 0 & 1 (or all if <= 2) are ready.
   * - Triggers system Notification + 3-note ascending Web Audio chord when the final scene finishes
   *   (only if not canceled).
   */
  const startWorkerQueue = useCallback(
    (
      project: VideoProject,
      apiKey: string,
      existingUrls: Record<number, string> = {},
      initialDetail?: string,
      autoOpenExport = false,
      notifyOnFinish = true
    ) => {
      const myToken = ++runTokenRef.current;
      const total = project.scenes.length;
      const localUrls: Record<number, string> = {};
      const remoteUrls: Record<number, string> = {};
      const states: Record<number, SceneGenState> = {};
      const tasks: Array<{ index: number; promptEn: string }> = [];

      let loadedCount = 0;
      let failedCount = 0;
      let latestDetail =
        initialDetail ||
        'Ejecutando cola en segundo plano (Web Worker · máx. 2 imágenes a la vez). Iniciamos al completar las primeras 2 escenas.';

      project.scenes.forEach((scene, i) => {
        if (existingUrls[i]) {
          localUrls[i] = existingUrls[i];
          remoteUrls[i] = scene.imageUrl;
          states[i] = 'loaded';
          loadedCount++;
        } else {
          localUrls[i] = '';
          remoteUrls[i] = scene.imageUrl;
          states[i] = 'pending';
          tasks.push({ index: i, promptEn: scene.imagePromptEn });
        }
      });

      const snapshot: ActiveRunSnapshot = {
        project,
        localUrls,
        remoteUrls,
        states,
        loadedCount,
        failedCount,
        totalScenes: total,
      };
      runSnapshotRef.current = snapshot;

      const persistJobProgress = (estado: 'generando' | 'completado') => {
        const { completedIndices, failedIndices } = buildCompletedAndFailed(
          states,
          total
        );
        const updatedProject: VideoProject = {
          ...project,
          scenes: project.scenes.map((s, i) => ({
            ...s,
            imageUrl: remoteUrls[i] || s.imageUrl,
          })),
        };
        void saveGenerationJob({
          projectId: project.id,
          estado,
          project: updatedProject,
          completedIndices,
          failedIndices,
          totalScenes: total,
          updatedAt: Date.now(),
        });
      };

      const threshold = Math.min(STREAMING_START_SCENES, total);
      const isInitialBatchReady = () => {
        for (let i = 0; i < threshold; i++) {
          if (states[i] !== 'loaded' && states[i] !== 'error') return false;
        }
        return true;
      };

      const openPlayerIfReady = (force = false) => {
        if (runTokenRef.current !== myToken || playerOpenedRef.current) return;
        if (!force && !isInitialBatchReady()) return;

        playerOpenedRef.current = true;
        activeProjectIdRef.current = project.id;
        setActiveSession({
          project: {
            ...project,
            scenes: project.scenes.map((s, i) => ({
              ...s,
              imageUrl: remoteUrls[i] || s.imageUrl,
            })),
          },
          sceneUrls: { ...localUrls },
          imageStates: toPlayerStates(states, total),
          autoOpenExport,
        });
        setGenerating(null);
      };

      const emitProgress = () => {
        if (runTokenRef.current !== myToken) return;
        const stillWorking = tasks.some(
          (t) => states[t.index] !== 'loaded' && states[t.index] !== 'error'
        );

        if (!playerOpenedRef.current) {
          setGenerating({
            stage: 'images',
            styleId: project.styleId,
            aspectRatio: project.aspectRatio,
            project,
            sceneUrls: { ...localUrls },
            sceneStateMap: { ...states },
            loadedCount,
            failedCount,
            totalScenes: total,
            statusDetail: latestDetail,
          });
        } else if (activeProjectIdRef.current === project.id) {
          setBgGen({ active: stillWorking, detail: latestDetail });
        }
      };

      // If nothing left to generate, open immediately without re-notifying
      if (tasks.length === 0) {
        persistJobProgress('completado');
        setPendingJob((prev) => (prev?.projectId === project.id ? null : prev));
        openPlayerIfReady(true);
        setBgGen({ active: false });
        runSnapshotRef.current = null;
        return;
      }

      // Mark job as actively generating in IndexedDB for automatic recovery
      setPendingJob(null);
      persistJobProgress('generando');

      if (isInitialBatchReady()) {
        openPlayerIfReady(true);
        setBgGen({ active: true, detail: latestDetail });
      } else {
        emitProgress();
      }

      const worker = new HordeQueueWorker();
      workerRef.current = worker;

      worker.start(
        {
          tasks,
          aspectRatio: project.aspectRatio,
          apiKey,
          maxConcurrency: MAX_CONCURRENCY,
        },
        {
          onStatus: (ev) => {
            if (runTokenRef.current !== myToken) return;
            if (ev.phase === 'processing' || ev.phase === 'downloading') {
              states[ev.index] = 'processing';
              latestDetail =
                ev.phase === 'downloading'
                  ? `Guardando escena ${ev.index + 1} en IndexedDB...`
                  : `Renderizando escena ${ev.index + 1} de ${total}${
                      typeof ev.waitTime === 'number' && ev.waitTime > 0
                        ? ` (~${ev.waitTime} s)`
                        : ''
                    }...`;
            } else {
              states[ev.index] = 'queued';
              if (ev.message) {
                latestDetail = ev.message;
              } else if (
                typeof ev.queuePosition === 'number' &&
                ev.queuePosition > 0
              ) {
                latestDetail = `Escena ${ev.index + 1} en cola (pos. ${
                  ev.queuePosition
                }${
                  typeof ev.waitTime === 'number' && ev.waitTime > 0
                    ? ` · ~${ev.waitTime} s`
                    : ''
                }).`;
              }
            }
            emitProgress();
          },

          onSceneDone: ({ index, blob, remoteUrl }) => {
            if (runTokenRef.current !== myToken) return;

            const localUrl = URL.createObjectURL(blob);
            localUrls[index] = localUrl;
            if (remoteUrl) remoteUrls[index] = remoteUrl;
            states[index] = 'loaded';
            loadedCount++;
            snapshot.loadedCount = loadedCount;
            latestDetail = `Escena ${index + 1} lista (${loadedCount} de ${total}).`;

            // Persist compressed image + updated job state scene-by-scene in IndexedDB
            void saveSceneImageToDb(project.id, index, blob);
            persistJobProgress('generando');

            if (playerOpenedRef.current && activeProjectIdRef.current === project.id) {
              setActiveSession((prev) => {
                if (!prev || prev.project.id !== project.id) return prev;
                return {
                  ...prev,
                  sceneUrls: { ...prev.sceneUrls, [index]: localUrl },
                  imageStates: { ...prev.imageStates, [index]: 'loaded' },
                };
              });
            }

            openPlayerIfReady(false);
            emitProgress();
          },

          onSceneError: ({ index }) => {
            if (runTokenRef.current !== myToken) return;
            states[index] = 'error';
            failedCount++;
            snapshot.failedCount = failedCount;
            latestDetail = `Escena ${index + 1} usará fondo de respaldo (puedes regenerarla luego).`;

            persistJobProgress('generando');

            if (playerOpenedRef.current && activeProjectIdRef.current === project.id) {
              setActiveSession((prev) => {
                if (!prev || prev.project.id !== project.id) return prev;
                return {
                  ...prev,
                  imageStates: { ...prev.imageStates, [index]: 'error' },
                };
              });
            }

            openPlayerIfReady(false);
            emitProgress();
          },

          onComplete: () => {
            if (runTokenRef.current !== myToken) return;
            workerRef.current = null;
            runSnapshotRef.current = null;

            const updatedProject: VideoProject = {
              ...project,
              scenes: project.scenes.map((s, i) => ({
                ...s,
                imageUrl: remoteUrls[i] || s.imageUrl,
              })),
            };
            setHistory(saveProjectToHistory(updatedProject));
            persistJobProgress('completado');
            setPendingJob((prev) =>
              prev?.projectId === project.id ? null : prev
            );
            setBgGen({ active: false });

            if (!playerOpenedRef.current) {
              openPlayerIfReady(true);
            }

            if (notifyOnFinish) {
              notifyMovieComplete(updatedProject.title);
            }
          },
        }
      );
    },
    []
  );

  const handleGenerate = useCallback(async () => {
    const trimmed = script.trim();
    if (trimmed.length < 15) {
      setError(
        'Pega un guion completo (mínimo 15 caracteres) con el texto de Narrador: antes de crear la película.'
      );
      return;
    }

    // Request Notification permission right on user gesture
    void requestMovieNotificationPermission();

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }

    stopActiveExecution();
    const myToken = runTokenRef.current;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    playerOpenedRef.current = false;
    runSnapshotRef.current = null;
    setCancelPrompt(null);
    setBgGen({ active: false });
    setError(null);

    setGenerating({
      stage: 'script',
      styleId,
      aspectRatio,
      sceneUrls: {},
      sceneStateMap: {},
      loadedCount: 0,
      failedCount: 0,
      totalScenes: 0,
    });

    try {
      let parsedProject: VideoProject | null = null;
      let parserDetail: string | undefined;

      try {
        const response = await fetch('/api/parse-script', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            script: trimmed,
            styleId,
            aspectRatio,
            titleHint: titleHint.trim() || undefined,
          }),
          signal: controller.signal,
        });

        const data = (await response.json().catch(() => ({}))) as {
          project?: VideoProject;
          parserMode?: string;
          error?: string;
        };

        if (response.status === 400 || response.status === 403) {
          throw new Error(
            data.error ||
              'No se pudo procesar el guion. Revisa los datos e intenta de nuevo.'
          );
        }

        if (response.ok && data.project) {
          parsedProject = {
            ...data.project,
            aspectRatio:
              data.project.aspectRatio === '9:16' ? '9:16' : aspectRatio,
          };
          if (data.parserMode === 'local-fallback') {
            parserDetail =
              'Gemini estaba saturado (503/429); dividimos tu guion localmente y ya estamos generando imágenes en segundo plano (Web Worker)...';
          }
        }
      } catch (fetchErr) {
        if (fetchErr instanceof DOMException && fetchErr.name === 'AbortError') {
          throw fetchErr;
        }
        if (
          fetchErr instanceof Error &&
          (fetchErr.message.includes('clave de Gemini') ||
            fetchErr.message.includes('mínimo 15 caracteres'))
        ) {
          throw fetchErr;
        }
      }

      if (controller.signal.aborted || runTokenRef.current !== myToken) return;

      if (!parsedProject) {
        parsedProject = parseScriptLocally({
          script: trimmed,
          styleId,
          aspectRatio,
          titleHint: titleHint.trim() || undefined,
        });
        parserDetail =
          'Usando divisor local de respaldo. Generando imágenes en segundo plano (Web Worker)...';
      }

      setHistory(saveProjectToHistory(parsedProject));
      startWorkerQueue(
        parsedProject,
        settings.hordeApiKey,
        {},
        parserDetail,
        false,
        true
      );
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Error al conectar con el servidor.';
      setError(message);
      setGenerating(null);
      setBgGen({ active: false });
    }
  }, [
    script,
    styleId,
    aspectRatio,
    titleHint,
    settings.hordeApiKey,
    stopActiveExecution,
    startWorkerQueue,
  ]);

  const handleOpenSavedProject = useCallback(
    async (project: VideoProject, autoOpenExport = false, isResume = false) => {
      if (isResume) {
        void requestMovieNotificationPermission();
      }
      stopActiveExecution();
      const myToken = runTokenRef.current;
      const controller = new AbortController();
      abortControllerRef.current = controller;
      playerOpenedRef.current = false;
      runSnapshotRef.current = null;
      setCancelPrompt(null);
      setBgGen({ active: false });
      setError(null);

      // 1) Load cached compressed images instantly from IndexedDB
      const validMap = await loadProjectImagesFromDb(project.id);
      if (controller.signal.aborted || runTokenRef.current !== myToken) return;

      // 2) For any scene not in IndexedDB, try fetching its saved R2 URL and caching it
      for (let i = 0; i < project.scenes.length; i++) {
        if (validMap[i]) continue;
        if (controller.signal.aborted || runTokenRef.current !== myToken) return;
        const s = project.scenes[i];
        if (s.imageUrl && s.imageUrl.startsWith('http')) {
          try {
            const { localUrl, blob } = await downloadToLocalBlob(
              s.imageUrl,
              controller.signal
            );
            validMap[i] = localUrl;
            void saveSceneImageToDb(project.id, i, blob);
          } catch {
            // Will regenerate via AI Horde Web Worker queue
          }
        }
      }

      if (controller.signal.aborted || runTokenRef.current !== myToken) return;

      const missingCount = project.scenes.length - Object.keys(validMap).length;
      if (missingCount > 0) {
        void requestMovieNotificationPermission();
      }

      startWorkerQueue(
        project,
        settings.hordeApiKey,
        validMap,
        isResume
          ? `Reanudando generación desde la escena ${
              Object.keys(validMap).length + 1
            } de ${project.scenes.length}...`
          : undefined,
        autoOpenExport,
        missingCount > 0
      );
    },
    [settings.hordeApiKey, stopActiveExecution, startWorkerQueue]
  );

  const handleResumePendingJob = useCallback(
    (job: GenerationJobRecord) => {
      setPendingJob(null);
      void handleOpenSavedProject(job.project, false, true);
    },
    [handleOpenSavedProject]
  );

  const handleDiscardPendingJob = useCallback((job: GenerationJobRecord) => {
    setPendingJob(null);
    setHistory(removeProjectFromHistory(job.projectId));
    void deleteGenerationJob(job.projectId);
    void deleteProjectImagesFromDb(job.projectId);
  }, []);

  /**
   * Real-time cancellation handler (called from GeneratingOverlay or CinemaPlayer background bar).
   * Immediately terminates the Web Worker and aborts all active fetch() calls,
   * then displays the quick modal: "Descartar y borrar" vs "Guardar progreso parcial".
   */
  const handleRequestCancelGeneration = useCallback(() => {
    const snap = runSnapshotRef.current;
    const wasInPlayer = Boolean(activeSession);

    // Stop worker & AbortController immediately
    stopActiveExecution();
    setBgGen({ active: false });

    // If still analyzing script (no project parsed yet), discard immediately without blocking dialog
    if (!snap && generating?.stage === 'script' && !generating.project) {
      setGenerating(null);
      return;
    }

    const project = snap?.project ?? generating?.project ?? activeSession?.project;
    const sceneUrls = snap
      ? { ...snap.localUrls }
      : generating
        ? { ...generating.sceneUrls }
        : { ...(activeSession?.sceneUrls ?? {}) };
    const sceneStateMap: Record<number, SceneGenState> = snap
      ? { ...snap.states }
      : generating
        ? { ...generating.sceneStateMap }
        : {};
    const loadedCount = snap
      ? snap.loadedCount
      : generating
        ? generating.loadedCount
        : Object.values(activeSession?.imageStates ?? {}).filter(
            (s) => s === 'loaded'
          ).length;
    const totalScenes = snap?.totalScenes ?? project?.scenes.length ?? 0;

    setGenerating(null);
    runSnapshotRef.current = null;

    setCancelPrompt({
      project,
      sceneUrls,
      sceneStateMap,
      loadedCount,
      totalScenes,
      wasInPlayer,
    });
  }, [activeSession, generating, stopActiveExecution]);

  const handleConfirmDiscard = useCallback(() => {
    const prompt = cancelPrompt;
    setCancelPrompt(null);
    if (prompt) {
      Object.values(prompt.sceneUrls).forEach((u) => {
        if (u && u.startsWith('blob:')) {
          URL.revokeObjectURL(u);
        }
      });
      if (prompt.project) {
        setHistory(removeProjectFromHistory(prompt.project.id));
        void deleteGenerationJob(prompt.project.id);
        void deleteProjectImagesFromDb(prompt.project.id);
      }
    }
    activeProjectIdRef.current = null;
    playerOpenedRef.current = false;
    setActiveSession(null);
    setActiveTab('create');
  }, [cancelPrompt]);

  const handleConfirmSavePartial = useCallback(() => {
    const prompt = cancelPrompt;
    setCancelPrompt(null);
    if (!prompt?.project) {
      return;
    }

    const total = prompt.project.scenes.length;
    const { completedIndices, failedIndices } = buildCompletedAndFailed(
      prompt.sceneStateMap,
      total
    );

    // Save project metadata in history and mark job as "parcial" in IndexedDB (already-cached images remain safe!)
    setHistory(saveProjectToHistory(prompt.project));
    void saveGenerationJob({
      projectId: prompt.project.id,
      estado: 'parcial',
      project: prompt.project,
      completedIndices,
      failedIndices,
      totalScenes: total,
      updatedAt: Date.now(),
    });
    setPendingJob((prev) =>
      prev?.projectId === prompt.project?.id ? null : prev
    );

    if (prompt.loadedCount > 0 || prompt.wasInPlayer) {
      activeProjectIdRef.current = prompt.project.id;
      playerOpenedRef.current = true;
      setActiveSession({
        project: prompt.project,
        sceneUrls: prompt.sceneUrls,
        imageStates: toPlayerStates(prompt.sceneStateMap, total, true),
        autoOpenExport: false,
      });
    } else {
      activeProjectIdRef.current = null;
      playerOpenedRef.current = false;
      setActiveSession(null);
      setActiveTab('library');
    }
  }, [cancelPrompt]);

  const handleSkipWait = useCallback(() => {
    if (!generating?.project) return;
    playerOpenedRef.current = true;
    activeProjectIdRef.current = generating.project.id;
    setActiveSession({
      project: generating.project,
      sceneUrls: { ...generating.sceneUrls },
      imageStates: toPlayerStates(
        generating.sceneStateMap,
        generating.project.scenes.length
      ),
      autoOpenExport: false,
    });
    setBgGen({ active: true, detail: generating.statusDetail });
    setGenerating(null);
  }, [generating]);

  const handleSceneImageUpdated = useCallback(
    (sceneIndex: number, localUrl: string, remoteUrl?: string, blob?: Blob) => {
      setActiveSession((prev) => {
        if (!prev) return prev;
        if (blob) {
          void saveSceneImageToDb(prev.project.id, sceneIndex, blob);
        }
        const updatedProject: VideoProject = {
          ...prev.project,
          scenes: prev.project.scenes.map((s, i) =>
            i === sceneIndex
              ? { ...s, imageUrl: remoteUrl || s.imageUrl }
              : s
          ),
        };
        setHistory(saveProjectToHistory(updatedProject));
        return {
          ...prev,
          project: updatedProject,
          sceneUrls: { ...prev.sceneUrls, [sceneIndex]: localUrl },
          imageStates: { ...prev.imageStates, [sceneIndex]: 'loaded' },
        };
      });
    },
    []
  );

  const handleSceneImageError = useCallback((sceneIndex: number) => {
    setActiveSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        imageStates: { ...prev.imageStates, [sceneIndex]: 'error' },
      };
    });
  }, []);

  const handleSceneImageLoading = useCallback((sceneIndex: number) => {
    setActiveSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        imageStates: { ...prev.imageStates, [sceneIndex]: 'loading' },
      };
    });
  }, []);

  const handleExitPlayer = useCallback(() => {
    stopActiveExecution();
    runSnapshotRef.current = null;
    activeProjectIdRef.current = null;
    playerOpenedRef.current = false;
    setBgGen({ active: false });
    setActiveSession(null);
    void refreshPendingJob();
  }, [stopActiveExecution, refreshPendingJob]);

  const handleEditScript = useCallback(
    (project: VideoProject) => {
      stopActiveExecution();
      runSnapshotRef.current = null;
      activeProjectIdRef.current = null;
      playerOpenedRef.current = false;
      setBgGen({ active: false });
      setTitleHint(project.title);
      setScript(project.originalScript);
      setStyleId(project.styleId);
      setAspectRatio(project.aspectRatio === '9:16' ? '9:16' : '16:9');
      setActiveSession(null);
      setActiveTab('create');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      void refreshPendingJob();
    },
    [stopActiveExecution, refreshPendingJob]
  );

  const handleDeleteProject = useCallback((projectId: string) => {
    setHistory(removeProjectFromHistory(projectId));
    setPendingJob((prev) => (prev?.projectId === projectId ? null : prev));
    void deleteGenerationJob(projectId);
    void deleteProjectImagesFromDb(projectId);
  }, []);

  return (
    <>
      {activeSession ? (
        <CinemaPlayer
          key={activeSession.project.id}
          project={activeSession.project}
          settings={settings}
          sceneUrls={activeSession.sceneUrls}
          imageStates={activeSession.imageStates}
          isBackgroundGenerating={bgGen.active}
          backgroundStatusDetail={bgGen.detail}
          autoOpenExport={activeSession.autoOpenExport}
          onSceneImageUpdated={handleSceneImageUpdated}
          onSceneImageError={handleSceneImageError}
          onSceneImageLoading={handleSceneImageLoading}
          onCancelBackgroundGeneration={handleRequestCancelGeneration}
          onExit={handleExitPlayer}
          onEditScript={handleEditScript}
        />
      ) : (
        <HomeView
          activeTab={activeTab}
          onTabChange={setActiveTab}
          titleHint={titleHint}
          onTitleHintChange={setTitleHint}
          script={script}
          onScriptChange={setScript}
          styleId={styleId}
          onStyleChange={setStyleId}
          aspectRatio={aspectRatio}
          onAspectRatioChange={setAspectRatio}
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
          onGenerate={() => void handleGenerate()}
          error={error}
          onClearError={() => setError(null)}
          history={history}
          onOpenProject={(proj, autoExport) =>
            void handleOpenSavedProject(proj, Boolean(autoExport), false)
          }
          onEditProject={handleEditScript}
          onDeleteProject={handleDeleteProject}
          pendingJob={pendingJob}
          onResumePendingJob={handleResumePendingJob}
          onDiscardPendingJob={handleDiscardPendingJob}
        />
      )}

      <AnimatePresence>
        {generating && (
          <GeneratingOverlay
            stage={generating.stage}
            styleId={generating.styleId}
            aspectRatio={generating.aspectRatio}
            projectTitle={generating.project?.title}
            loadedCount={generating.loadedCount}
            totalScenes={generating.totalScenes}
            failedCount={generating.failedCount}
            sceneStateMap={generating.sceneStateMap}
            statusDetail={generating.statusDetail}
            streamingThreshold={STREAMING_START_SCENES}
            onSkipWait={
              generating.stage === 'images' ? handleSkipWait : undefined
            }
            onCancel={handleRequestCancelGeneration}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {cancelPrompt && (
          <CancelGenerationModal
            projectTitle={cancelPrompt.project?.title}
            loadedCount={cancelPrompt.loadedCount}
            totalScenes={cancelPrompt.totalScenes}
            hasProject={Boolean(cancelPrompt.project)}
            onDiscard={handleConfirmDiscard}
            onSavePartial={handleConfirmSavePartial}
          />
        )}
      </AnimatePresence>
    </>
  );
}
