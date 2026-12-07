import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Captions,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileEdit,
  Loader2,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  SkipBack,
  SkipForward,
  Square,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { getStylePreset } from '../data/presets';
import type {
  AmbientMusicMood,
  StudioSettings,
  SubtitleStyleMode,
  VideoProject,
} from '../types/story';
import { generateHordeImage } from '../utils/aiHorde';
import { LiveAmbientPlayer, MUSIC_MOOD_OPTIONS } from '../utils/ambientMusic';
import { getSpanishVoices, isSpeechSupported, type VoiceOption } from '../utils/speech';
import { formatTime } from '../utils/storage';
import { buildSubtitleCues, getActiveSubtitleState } from '../utils/subtitles';
import { useScreenWakeLock } from '../utils/wakeLock';
import {
  exportProjectToWebm,
  triggerBlobDownload,
  type ExportAudioMode,
  type ExportProgress,
  type ExportResult,
} from '../utils/webmExporter';
import { ParticleCanvas } from './ParticleCanvas';

export type PlayerImageState = 'loading' | 'loaded' | 'error';

interface CinemaPlayerProps {
  project: VideoProject;
  settings: StudioSettings;
  sceneUrls: Record<number, string>;
  imageStates: Record<number, PlayerImageState>;
  isBackgroundGenerating?: boolean;
  backgroundStatusDetail?: string;
  autoOpenExport?: boolean;
  onSceneImageUpdated?: (
    sceneIndex: number,
    localUrl: string,
    remoteUrl?: string,
    blob?: Blob
  ) => void;
  onSceneImageError?: (sceneIndex: number) => void;
  onSceneImageLoading?: (sceneIndex: number) => void;
  onCancelBackgroundGeneration?: () => void;
  onExit: () => void;
  onEditScript: (project: VideoProject) => void;
}

const SPEED_OPTIONS = [0.85, 0.95, 1, 1.1, 1.25] as const;

function computeSceneDuration(narration: string, fallbackSec: number, rate: number): number {
  const words = narration.trim().split(/\s+/).filter(Boolean).length;
  const est = words > 0 ? Math.max(8, Math.min(22, words / 2.3 + 0.9)) : fallbackSec;
  return est / rate;
}

export function CinemaPlayer({
  project,
  settings,
  sceneUrls,
  imageStates,
  isBackgroundGenerating = false,
  backgroundStatusDetail,
  autoOpenExport = false,
  onSceneImageUpdated,
  onSceneImageError,
  onSceneImageLoading,
  onCancelBackgroundGeneration,
  onExit,
  onEditScript,
}: CinemaPlayerProps) {
  const monitorRef = useRef<HTMLDivElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const exportPreviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const ambientPlayerRef = useRef<LiveAmbientPlayer | null>(null);

  const speechActiveIdRef = useRef(0);
  const speechErroredRef = useRef(false);
  const advanceLockRef = useRef(false);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const voicesRef = useRef<VoiceOption[]>([]);
  const advanceToNextRef = useRef<() => void>(() => {});
  const autoExportOpenedRef = useRef(false);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [previousImageUrl, setPreviousImageUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(!autoOpenExport);
  const [isFinished, setIsFinished] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyleMode>(
    settings.defaultSubtitleStyle
  );
  const [musicMood, setMusicMood] = useState<AmbientMusicMood>(
    settings.defaultMusicMood
  );
  const [musicVolume, setMusicVolume] = useState<number>(settings.defaultMusicVolume);
  const [showMusicMenu, setShowMusicMenu] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(0.95);
  const [deepPitch, setDeepPitch] = useState(settings.defaultDeepPitch);
  const [showVoiceMenu, setShowVoiceMenu] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [expandedPromptIdx, setExpandedPromptIdx] = useState<number | null>(null);

  const [sceneElapsed, setSceneElapsed] = useState(0);
  const [charIndex, setCharIndex] = useState<number | null>(null);
  const [replayNonce, setReplayNonce] = useState(0);

  // Web Speech API Spanish voices (male deep documentary ranked first)
  const speechSupported = useMemo(() => isSpeechSupported(), []);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [selectedVoiceURI, setSelectedVoiceURI] = useState<string>('');

  // Export modal state
  const [showExportModal, setShowExportModal] = useState(autoOpenExport);
  const [exportAudioMode, setExportAudioMode] = useState<ExportAudioMode>('auto-voice');
  const [exportTtsVoice, setExportTtsVoice] = useState<'Charon' | 'Fenrir' | 'Puck'>('Charon');
  const [exportSubtitles, setExportSubtitles] = useState(true);
  const [customAudioFile, setCustomAudioFile] = useState<File | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);

  const isVertical = project.aspectRatio === '9:16';
  const stylePreset = useMemo(
    () => getStylePreset(project.styleId),
    [project.styleId]
  );

  const currentScene = project.scenes[currentIndex] ?? project.scenes[0];
  const currentImageUrl = sceneUrls[currentIndex] ?? '';
  const currentImageState: PlayerImageState = imageStates[currentIndex] ?? 'loading';

  // Progressive streaming: if playback catches up to a scene still generating, pause smoothly until ready
  const waitingForScene =
    isPlaying && !isFinished && !showExportModal && currentImageState === 'loading' && !currentImageUrl;

  const activePlayback = isPlaying && !isFinished && !showExportModal && !waitingForScene;

  // Keep screen awake during playback, background generation, and .webm export
  useScreenWakeLock(activePlayback || isExporting || isBackgroundGenerating);

  const subtitleCues = useMemo(
    () => buildSubtitleCues(currentScene.narration),
    [currentScene.narration]
  );

  const sceneDurations = useMemo(
    () =>
      project.scenes.map((s) =>
        computeSceneDuration(s.narration, s.estimatedSeconds, playbackRate)
      ),
    [project.scenes, playbackRate]
  );

  const sceneDuration = sceneDurations[currentIndex] ?? 13;

  const totalDuration = useMemo(
    () => sceneDurations.reduce((a, b) => a + b, 0),
    [sceneDurations]
  );

  const elapsedBeforeCurrent = useMemo(
    () => sceneDurations.slice(0, currentIndex).reduce((a, b) => a + b, 0),
    [sceneDurations, currentIndex]
  );

  const totalElapsed = isFinished
    ? totalDuration
    : Math.min(totalDuration, elapsedBeforeCurrent + sceneElapsed);

  const totalProgressPercent =
    totalDuration > 0 ? Math.min(100, (totalElapsed / totalDuration) * 100) : 0;

  const sceneProgressRatio =
    sceneDuration > 0 ? Math.min(1, sceneElapsed / sceneDuration) : 0;

  const activeSubState = useMemo(
    () => getActiveSubtitleState(subtitleCues, sceneProgressRatio, charIndex),
    [subtitleCues, sceneProgressRatio, charIndex]
  );

  // Sync autoOpenExport once
  useEffect(() => {
    if (autoOpenExport && !autoExportOpenedRef.current) {
      autoExportOpenedRef.current = true;
      setIsPlaying(false);
      setShowExportModal(true);
    }
  }, [autoOpenExport]);

  // Procedural Web Audio ambient music lifecycle
  useEffect(() => {
    const player = new LiveAmbientPlayer();
    ambientPlayerRef.current = player;
    return () => {
      player.dispose();
      ambientPlayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const player = ambientPlayerRef.current;
    if (!player) return;
    if (activePlayback && musicMood !== 'none' && musicVolume > 0.001) {
      void player.start(musicMood, musicVolume);
    } else {
      player.stop();
    }
  }, [activePlayback, musicMood, musicVolume]);

  // Discover Spanish voices, prioritizing deepest natural male voice
  useEffect(() => {
    if (!speechSupported) return;
    const syncVoices = () => {
      const esVoices = getSpanishVoices();
      voicesRef.current = esVoices;
      setVoices(esVoices);
      setSelectedVoiceURI((prev) => {
        if (prev && esVoices.some((v) => v.voiceURI === prev)) return prev;
        return esVoices[0]?.voiceURI ?? '';
      });
    };
    syncVoices();
    window.speechSynthesis.addEventListener('voiceschanged', syncVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', syncVoices);
    };
  }, [speechSupported]);

  const regenerateSceneImage = useCallback(
    async (idx: number) => {
      const scene = project.scenes[idx];
      if (!scene) return;
      onSceneImageLoading?.(idx);
      try {
        const { localUrl, remoteUrl, blob } = await generateHordeImage({
          promptEn: scene.imagePromptEn,
          aspectRatio: project.aspectRatio,
          apiKey: settings.hordeApiKey,
        });
        onSceneImageUpdated?.(idx, localUrl, remoteUrl, blob);
      } catch {
        onSceneImageError?.(idx);
      }
    },
    [
      project.scenes,
      project.aspectRatio,
      settings.hordeApiKey,
      onSceneImageUpdated,
      onSceneImageError,
      onSceneImageLoading,
    ]
  );

  const cancelSpeech = useCallback(() => {
    speechActiveIdRef.current += 1;
    speechErroredRef.current = false;
    if (speechSupported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser cancel quirk
      }
    }
    utteranceRef.current = null;
  }, [speechSupported]);

  const goToScene = useCallback(
    (targetIndex: number, keepPlaying = true) => {
      cancelSpeech();
      advanceLockRef.current = false;
      const clamped = Math.max(0, Math.min(project.scenes.length - 1, targetIndex));
      if (clamped !== currentIndex && sceneUrls[currentIndex]) {
        setPreviousImageUrl(sceneUrls[currentIndex]);
      }
      setIsFinished(false);
      setCurrentIndex(clamped);
      setSceneElapsed(0);
      setCharIndex(null);
      setReplayNonce((n) => n + 1);
      setIsPlaying(keepPlaying);
    },
    [cancelSpeech, project.scenes.length, currentIndex, sceneUrls]
  );

  const handleRestart = useCallback(() => {
    setPreviousImageUrl(null);
    goToScene(0, true);
  }, [goToScene]);

  const advanceToNext = useCallback(() => {
    if (advanceLockRef.current) return;
    advanceLockRef.current = true;
    cancelSpeech();

    if (currentIndex + 1 < project.scenes.length) {
      if (sceneUrls[currentIndex]) {
        setPreviousImageUrl(sceneUrls[currentIndex]);
      }
      setCurrentIndex((i) => i + 1);
      setSceneElapsed(0);
      setCharIndex(null);
      setReplayNonce((n) => n + 1);
      window.setTimeout(() => {
        advanceLockRef.current = false;
      }, 150);
    } else {
      setIsPlaying(false);
      setIsFinished(true);
      window.setTimeout(() => {
        advanceLockRef.current = false;
      }, 150);
    }
  }, [cancelSpeech, project.scenes.length, currentIndex, sceneUrls]);

  useEffect(() => {
    advanceToNextRef.current = advanceToNext;
  }, [advanceToNext]);

  // Ref-stabilized Web Speech API narration.
  // Scene advance is driven STRICTLY by utterance.onend so narration never cuts off or repeats.
  useEffect(() => {
    cancelSpeech();
    if (!activePlayback || isMuted || !speechSupported) {
      return;
    }

    const text = currentScene.narration.trim();
    if (!text) {
      const t = window.setTimeout(() => advanceToNextRef.current(), 350);
      return () => window.clearTimeout(t);
    }

    const myUtteranceId = ++speechActiveIdRef.current;
    speechErroredRef.current = false;
    let endTimeout: number | null = null;

    const startTimer = window.setTimeout(() => {
      if (speechActiveIdRef.current !== myUtteranceId) return;
      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        const chosenVoice = voicesRef.current.find(
          (v) => v.voiceURI === selectedVoiceURI
        )?.voice;
        if (chosenVoice) {
          utterance.voice = chosenVoice;
          utterance.lang = chosenVoice.lang;
        } else {
          utterance.lang = 'es-ES';
        }
        utterance.rate = playbackRate;
        utterance.pitch = deepPitch ? 0.91 : 1.0;
        utterance.volume = 1.0;

        utterance.onboundary = (event) => {
          if (speechActiveIdRef.current !== myUtteranceId) return;
          if (typeof event.charIndex === 'number') {
            setCharIndex(event.charIndex);
          }
        };

        utterance.onend = () => {
          if (speechActiveIdRef.current !== myUtteranceId) return;
          utteranceRef.current = null;
          endTimeout = window.setTimeout(() => {
            if (speechActiveIdRef.current === myUtteranceId) {
              advanceToNextRef.current();
            }
          }, 450);
        };

        utterance.onerror = (event) => {
          if (speechActiveIdRef.current !== myUtteranceId) return;
          if (event.error === 'canceled' || event.error === 'interrupted') {
            return;
          }
          utteranceRef.current = null;
          speechErroredRef.current = true;
        };

        utteranceRef.current = utterance;
        window.speechSynthesis.speak(utterance);
      } catch {
        speechErroredRef.current = true;
      }
    }, 80);

    return () => {
      window.clearTimeout(startTimer);
      if (endTimeout !== null) window.clearTimeout(endTimeout);
      cancelSpeech();
    };
  }, [
    project.id,
    currentIndex,
    currentScene.narration,
    activePlayback,
    isMuted,
    playbackRate,
    deepPitch,
    selectedVoiceURI,
    speechSupported,
    replayNonce,
    cancelSpeech,
  ]);

  useEffect(() => {
    return () => {
      cancelSpeech();
      exportAbortRef.current?.abort();
    };
  }, [cancelSpeech]);

  // Smooth progress ticker (holds at 97% while Web Speech is active so sentences never cut off)
  useEffect(() => {
    if (!activePlayback) return;

    const tickMs = 100;
    const interval = window.setInterval(() => {
      setSceneElapsed((prev) => {
        const next = prev + tickMs / 1000;
        const waitingForSpeechOnEnd =
          speechSupported && !isMuted && !speechErroredRef.current;

        if (waitingForSpeechOnEnd) {
          return Math.min(sceneDuration * 0.97, next);
        }

        if (next >= sceneDuration) {
          window.setTimeout(() => advanceToNextRef.current(), 0);
          return sceneDuration;
        }
        return next;
      });
    }, tickMs);

    return () => window.clearInterval(interval);
  }, [activePlayback, isMuted, speechSupported, sceneDuration]);

  const togglePlayPause = useCallback(() => {
    if (isFinished) {
      handleRestart();
      return;
    }
    setIsPlaying((prev) => {
      if (prev) {
        cancelSpeech();
      }
      return !prev;
    });
  }, [isFinished, handleRestart, cancelSpeech]);

  // Fullscreen on monitor
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const el = monitorRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Restricted inside some iframes
    }
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        showExportModal ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        if (currentIndex + 1 < project.scenes.length) {
          goToScene(currentIndex + 1, isPlaying);
        }
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        goToScene(Math.max(0, currentIndex - 1), isPlaying);
      } else if (e.key.toLowerCase() === 'r') {
        handleRestart();
      } else if (e.key.toLowerCase() === 'm') {
        setIsMuted((m) => !m);
      } else if (e.key.toLowerCase() === 'c') {
        setShowSubtitles((s) => !s);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    showExportModal,
    togglePlayPause,
    currentIndex,
    project.scenes.length,
    goToScene,
    isPlaying,
    handleRestart,
  ]);

  const handleScrub = (e: React.MouseEvent<HTMLDivElement>) => {
    const bar = progressBarRef.current;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(0.9999, (e.clientX - rect.left) / rect.width));
    const targetSec = ratio * totalDuration;

    let acc = 0;
    for (let i = 0; i < sceneDurations.length; i++) {
      const dur = sceneDurations[i];
      if (targetSec <= acc + dur || i === sceneDurations.length - 1) {
        goToScene(i, isPlaying);
        return;
      }
      acc += dur;
    }
  };

  const cycleSpeed = () => {
    const idx = SPEED_OPTIONS.indexOf(playbackRate as (typeof SPEED_OPTIONS)[number]);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    setPlaybackRate(next);
  };

  const openExportDialog = () => {
    cancelSpeech();
    setIsPlaying(false);
    setShowVoiceMenu(false);
    setShowMusicMenu(false);
    setExportError(null);
    setExportResult(null);
    setExportProgress(null);
    setShowExportModal(true);
  };

  const startWebmExport = async () => {
    if (exportAudioMode === 'custom-file' && !customAudioFile) {
      setExportError('Selecciona un archivo de audio (.mp3, .wav o .m4a) antes de grabar.');
      return;
    }

    exportAbortRef.current?.abort();
    const controller = new AbortController();
    exportAbortRef.current = controller;

    setIsExporting(true);
    setExportError(null);
    setExportResult(null);

    try {
      const result = await exportProjectToWebm({
        project,
        sceneUrlOverrides: sceneUrls,
        includeSubtitles: exportSubtitles,
        subtitleStyle,
        audioMode: exportAudioMode,
        musicMood,
        musicVolume,
        customAudioFile,
        ttsVoiceName: exportTtsVoice,
        previewCanvas: exportPreviewCanvasRef.current,
        signal: controller.signal,
        onProgress: (prog) => setExportProgress(prog),
      });

      setExportResult(result);
      triggerBlobDownload(result.blob, result.filename);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setExportProgress(null);
      } else {
        const msg =
          err instanceof Error
            ? err.message
            : 'No se pudo completar la grabación del video .webm.';
        setExportError(msg);
      }
    } finally {
      setIsExporting(false);
    }
  };

  const closeExportDialog = () => {
    if (isExporting) {
      exportAbortRef.current?.abort();
      setIsExporting(false);
    }
    setShowExportModal(false);
  };

  const loadedCount = Object.values(imageStates).filter((s) => s === 'loaded').length;
  const activeVoice = voices.find((v) => v.voiceURI === selectedVoiceURI);
  const activeMoodLabel =
    MUSIC_MOOD_OPTIONS.find((m) => m.id === musicMood)?.label ?? 'Sin música';

  const kenBurnsClass = `ken-burns-${currentScene.cameraMotion} ${
    !activePlayback ? 'ken-burns-paused' : ''
  }`;

  return (
    <div className="min-h-screen bg-[#07080b] text-zinc-100 flex flex-col">
      {/* Studio Top Bar */}
      <header className="sticky top-0 z-40 h-16 bg-[#0a0c12]/85 backdrop-blur-xl border-b border-white/[0.08]">
        <div className="max-w-7xl mx-auto h-full px-3 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                cancelSpeech();
                onExit();
              }}
              className="min-h-[40px] px-2.5 sm:px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-zinc-200 inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Estudio</span>
            </button>

            <div className="min-w-0">
              <h1 className="font-display text-sm sm:text-base font-bold text-white truncate">
                {project.title}
              </h1>
              <p className="text-[11px] sm:text-xs text-zinc-400 tabular-nums truncate">
                {project.aspectRatio} · {stylePreset.name} · {project.scenes.length} escenas ·{' '}
                {formatTime(totalDuration)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                cancelSpeech();
                onEditScript(project);
              }}
              className="hidden md:inline-flex min-h-[40px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-medium text-zinc-200 items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            >
              <FileEdit className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Editar guion</span>
            </button>

            <button
              type="button"
              onClick={openExportDialog}
              className="min-h-[40px] px-3.5 sm:px-4 rounded-xl bg-gradient-to-r from-rose-600 to-rose-500 hover:from-rose-500 hover:to-rose-400 text-xs sm:text-sm font-semibold text-white inline-flex items-center gap-2 transition-colors whitespace-nowrap shadow-lg shadow-rose-950/40 cursor-pointer"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Descargar Video (.webm)</span>
              <span className="sm:hidden">Descargar</span>
            </button>
          </div>
        </div>
      </header>

      {/* Live background generation progress bar + prominent red Cancelar generación button */}
      {isBackgroundGenerating && (
        <div className="bg-[#11131b]/95 border-b border-rose-500/25">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-1 min-w-[200px]">
              <Loader2 className="w-4 h-4 text-rose-400 animate-spin shrink-0" aria-hidden="true" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 text-xs text-zinc-200 tabular-nums mb-1">
                  <span className="truncate">
                    {backgroundStatusDetail || 'Generando escenas restantes en segundo plano...'}
                  </span>
                  <span className="font-semibold shrink-0">
                    {loadedCount}/{project.scenes.length}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-white/[0.09] rounded-full overflow-hidden">
                  <div
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round((loadedCount / Math.max(1, project.scenes.length)) * 100)
                      )}%`,
                    }}
                    className="h-full bg-gradient-to-r from-rose-600 to-rose-400 transition-[width] duration-300"
                  />
                </div>
              </div>
            </div>

            {onCancelBackgroundGeneration && (
              <button
                type="button"
                onClick={onCancelBackgroundGeneration}
                className="min-h-[34px] px-3 rounded-lg bg-red-600 hover:bg-red-500 active:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-md shadow-red-950/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                <span>Cancelar generación</span>
              </button>
            )}
          </div>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-5 sm:py-6 flex flex-col gap-6">
        {/* Main Program Monitor (16:9 or 9:16) + Transport Controls */}
        <section aria-label={`Monitor de reproducción ${project.aspectRatio}`}>
          <div className="studio-glass rounded-2xl overflow-hidden">
            {/* Stage container */}
            <div className={isVertical ? 'bg-[#050609] py-3 sm:py-5 px-2 flex justify-center' : ''}>
              <div
                ref={monitorRef}
                onClick={togglePlayPause}
                className={`relative bg-black overflow-hidden select-none cursor-pointer ${
                  isVertical
                    ? 'aspect-[9/16] w-full max-w-[390px] max-h-[74vh] rounded-xl ring-1 ring-white/10 shadow-2xl'
                    : 'w-full aspect-video'
                }`}
              >
                {/* Fallback backdrop */}
                <div
                  className={`absolute inset-0 bg-gradient-to-br ${stylePreset.fallbackGradient}`}
                >
                  <img
                    src={stylePreset.imageUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover opacity-20 blur-xl scale-110"
                  />
                </div>

                {/* Previous image for seamless 0.8s crossfade */}
                {previousImageUrl && (
                  <img
                    src={previousImageUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 w-full h-full object-cover opacity-100"
                  />
                )}

                {/* Active Scene Image with Ken Burns slow zoom/pan & 0.8s crossfade */}
                {currentImageState !== 'error' && currentImageUrl && (
                  <img
                    key={`${project.id}-${currentIndex}-${currentImageUrl}-${replayNonce}`}
                    src={currentImageUrl}
                    alt={currentScene.title}
                    referrerPolicy="no-referrer"
                    onError={() => onSceneImageError?.(currentIndex)}
                    className={`absolute inset-0 w-full h-full object-cover will-change-transform transition-opacity duration-[800ms] ease-out ${kenBurnsClass} ${
                      currentImageState === 'loaded' || currentImageUrl
                        ? 'opacity-100'
                        : 'opacity-0'
                    }`}
                  />
                )}

                {/* Floating dust/light particles overlay */}
                <ParticleCanvas isPlaying={activePlayback} density={isVertical ? 24 : 34} />

                {/* Subtle dark cinematic vignette around edges */}
                <div className="pointer-events-none absolute inset-0 cinema-vignette" />

                {/* Bottom scrim for subtitles */}
                <div
                  className={`pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent ${
                    isVertical ? 'h-56' : 'h-44'
                  }`}
                />

                {/* Graceful progressive wait overlay if user catches up to still-generating scene */}
                {waitingForScene && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-black/60 backdrop-blur-sm z-10"
                  >
                    <Loader2 className="w-9 h-9 text-rose-400 animate-spin mb-3" />
                    <p className="font-display text-base sm:text-lg font-semibold text-white">
                      Generando escena {currentScene.index} en AI Horde...
                    </p>
                    <p className="text-xs text-zinc-300 mt-1 max-w-xs">
                      {backgroundStatusDetail ||
                        'La película continuará automáticamente en cuanto termine esta imagen.'}
                    </p>
                  </div>
                )}

                {/* Error fallback inside monitor */}
                {currentImageState === 'error' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-black/55 z-10">
                    <p className="text-xs text-zinc-400 mb-1">
                      Escena {currentScene.index} · {currentScene.timestampLabel}
                    </p>
                    <p className="font-display text-lg sm:text-2xl font-semibold text-white max-w-md">
                      {currentScene.title}
                    </p>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void regenerateSceneImage(currentIndex);
                      }}
                      className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      Reintentar imagen
                    </button>
                  </div>
                )}

                {/* Center Play / Replay overlay when paused or finished */}
                {(!isPlaying || isFinished) && !waitingForScene && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 z-10">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        togglePlayPause();
                      }}
                      aria-label={isFinished ? 'Reiniciar película' : 'Reproducir'}
                      className="pointer-events-auto w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-black/70 hover:bg-rose-600 border border-white/30 text-white flex items-center justify-center backdrop-blur-md transition-colors shadow-2xl cursor-pointer"
                    >
                      {isFinished ? (
                        <RotateCcw className="w-7 h-7 sm:w-8 sm:h-8" aria-hidden="true" />
                      ) : (
                        <Play
                          className="w-7 h-7 sm:w-9 sm:h-9 fill-current ml-1"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  </div>
                )}

                {/* MODERN YOUTUBE SUBTITLES (6–8 words with active word highlight) */}
                {showSubtitles && activeSubState && !isFinished && !waitingForScene && (
                  <div
                    aria-live="polite"
                    className={`pointer-events-none absolute inset-x-0 flex justify-center z-10 ${
                      isVertical
                        ? 'bottom-12 px-4'
                        : 'bottom-4 sm:bottom-7 lg:bottom-9 px-4 sm:px-10 lg:px-14'
                    }`}
                  >
                    <p
                      className={`text-center font-sans font-extrabold leading-snug tracking-tight transition-all ${
                        isVertical
                          ? 'text-lg sm:text-xl max-w-[92%]'
                          : 'text-base sm:text-2xl md:text-3xl lg:text-[32px] max-w-4xl'
                      } ${
                        subtitleStyle === 'glass'
                          ? 'bg-[#090b10]/72 backdrop-blur-md border border-white/15 rounded-2xl px-4 sm:px-6 py-2 sm:py-2.5 shadow-2xl'
                          : 'subtitle-stroke'
                      }`}
                    >
                      {activeSubState.cue.words.map((word, wIdx) => {
                        const isActiveWord = wIdx === activeSubState.activeWordIndex;
                        return (
                          <span key={`${wIdx}-${word}`}>
                            <span
                              className={
                                isActiveWord
                                  ? 'text-rose-300 transition-colors duration-100'
                                  : 'text-white'
                              }
                            >
                              {word}
                            </span>
                            {wIdx < activeSubState.cue.words.length - 1 ? ' ' : ''}
                          </span>
                        );
                      })}
                    </p>
                  </div>
                )}

                {/* End banner over monitor */}
                {isFinished && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute inset-x-0 bottom-5 sm:bottom-8 px-4 flex flex-wrap items-center justify-center gap-2.5 z-20"
                  >
                    <button
                      type="button"
                      onClick={handleRestart}
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-zinc-900/95 hover:bg-zinc-800 border border-white/20 text-xs sm:text-sm font-semibold text-white inline-flex items-center gap-2 cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" aria-hidden="true" />
                      Reiniciar
                    </button>
                    <button
                      type="button"
                      onClick={openExportDialog}
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs sm:text-sm font-semibold text-white inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Download className="w-4 h-4" aria-hidden="true" />
                      Descargar .webm
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Studio Control Deck */}
            <div className="px-4 sm:px-6 py-4 bg-[#0d0f16]/95 border-t border-white/[0.08]">
              {/* Timecode + Scene label */}
              <div className="flex items-center justify-between gap-4 text-xs sm:text-sm text-zinc-400 mb-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-semibold text-white tabular-nums whitespace-nowrap shrink-0">
                    Escena {currentScene.index}/{project.scenes.length}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums text-zinc-400 whitespace-nowrap shrink-0">
                    {currentScene.timestampLabel}
                  </span>
                  <span aria-hidden="true" className="hidden sm:inline">
                    ·
                  </span>
                  <span className="hidden sm:inline truncate text-zinc-300">
                    {currentScene.title}
                  </span>
                </div>
                <span className="font-mono text-xs sm:text-sm text-zinc-100 tabular-nums whitespace-nowrap shrink-0">
                  {formatTime(totalElapsed)} / {formatTime(totalDuration)}
                </span>
              </div>

              {/* Total Progress Scrubber */}
              <div
                ref={progressBarRef}
                role="slider"
                aria-label="Barra de progreso de la película"
                aria-valuemin={0}
                aria-valuemax={Math.round(totalDuration)}
                aria-valuenow={Math.round(totalElapsed)}
                tabIndex={0}
                onClick={handleScrub}
                className="group relative h-6 flex items-center cursor-pointer mb-3"
              >
                <div className="relative w-full h-2 group-hover:h-2.5 bg-white/[0.09] rounded-full overflow-hidden transition-all">
                  <div
                    style={{ width: `${totalProgressPercent}%` }}
                    className="h-full bg-gradient-to-r from-rose-600 to-rose-400 transition-[width] duration-100 ease-linear"
                  />
                  {project.scenes.length > 1 &&
                    (() => {
                      let acc = 0;
                      return sceneDurations.slice(0, -1).map((dur, idx) => {
                        acc += dur;
                        const pct = totalDuration > 0 ? (acc / totalDuration) * 100 : 0;
                        return (
                          <span
                            key={idx}
                            style={{ left: `${pct}%` }}
                            aria-hidden="true"
                            className="absolute top-0 bottom-0 w-px bg-black/80"
                          />
                        );
                      });
                    })()}
                </div>
              </div>

              {/* Transport buttons row */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
                    className="min-h-[42px] px-4 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-xs sm:text-sm inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="w-4 h-4 fill-current" aria-hidden="true" />
                        <span>Pausar</span>
                      </>
                    ) : (
                      <>
                        <Play
                          className="w-4 h-4 fill-current ml-0.5"
                          aria-hidden="true"
                        />
                        <span>Play</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleRestart}
                    aria-label="Reiniciar película"
                    className="min-h-[42px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] text-zinc-200 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" aria-hidden="true" />
                    <span className="hidden sm:inline">Reiniciar</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => goToScene(currentIndex - 1, isPlaying)}
                    disabled={currentIndex === 0}
                    aria-label="Escena anterior"
                    className="min-w-[40px] min-h-[40px] rounded-xl bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.08] text-zinc-200 disabled:opacity-35 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <SkipBack className="w-4 h-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => goToScene(currentIndex + 1, isPlaying)}
                    disabled={currentIndex >= project.scenes.length - 1}
                    aria-label="Siguiente escena"
                    className="min-w-[40px] min-h-[40px] rounded-xl bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.08] text-zinc-200 disabled:opacity-35 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <SkipForward className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                {/* Audio, Ambient Music, Subtitles, Speed & Fullscreen */}
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={cycleSpeed}
                    aria-label="Velocidad de narración"
                    className="min-h-[40px] px-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.08] text-xs font-semibold tabular-nums text-zinc-200 whitespace-nowrap cursor-pointer"
                  >
                    {playbackRate}x
                  </button>

                  {/* Subtitle toggle + style switch */}
                  <button
                    type="button"
                    onClick={() => {
                      if (!showSubtitles) {
                        setShowSubtitles(true);
                      } else if (subtitleStyle === 'glass') {
                        setSubtitleStyle('outline');
                      } else {
                        setShowSubtitles(false);
                        setSubtitleStyle('glass');
                      }
                    }}
                    title={
                      !showSubtitles
                        ? 'Subtítulos ocultos (clic para activar)'
                        : subtitleStyle === 'glass'
                          ? 'Subtítulos: fondo translúcido (clic para borde negro)'
                          : 'Subtítulos: borde negro (clic para ocultar)'
                    }
                    className={`min-h-[40px] px-2.5 rounded-xl border inline-flex items-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      showSubtitles
                        ? 'bg-white/[0.12] text-white border-white/20'
                        : 'bg-white/[0.04] text-zinc-500 border-white/[0.08] hover:text-zinc-200'
                    }`}
                  >
                    <Captions className="w-4 h-4" aria-hidden="true" />
                    <span className="hidden lg:inline">
                      {!showSubtitles
                        ? 'Off'
                        : subtitleStyle === 'glass'
                          ? 'Glass'
                          : 'Borde'}
                    </span>
                  </button>

                  {/* Ambient Music Mood & Independent Volume dropdown */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        setShowMusicMenu((v) => !v);
                        setShowVoiceMenu(false);
                      }}
                      aria-label="Música ambiental"
                      className={`min-h-[40px] px-2.5 sm:px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                        musicMood !== 'none'
                          ? 'bg-rose-600/20 border-rose-500/40 text-rose-100'
                          : 'bg-white/[0.05] hover:bg-white/[0.11] border-white/[0.08] text-zinc-300'
                      }`}
                    >
                      <Music className="w-4 h-4" aria-hidden="true" />
                      <span className="hidden md:inline max-w-[125px] truncate">
                        {activeMoodLabel}
                      </span>
                    </button>

                    {showMusicMenu && (
                      <div className="absolute right-0 bottom-12 w-72 rounded-2xl bg-[#11131c]/98 backdrop-blur-xl border border-white/15 shadow-2xl p-3.5 z-50 space-y-3">
                        <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
                          <span className="text-xs font-semibold text-white">
                            Música ambiental (Web Audio)
                          </span>
                          <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
                            {Math.round(musicVolume * 100)}%
                          </span>
                        </div>

                        <div className="space-y-1">
                          {MUSIC_MOOD_OPTIONS.map((opt) => {
                            const active = musicMood === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => setMusicMood(opt.id)}
                                className={`w-full text-left px-2.5 py-2 rounded-xl text-xs transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-rose-600 text-white font-medium'
                                    : 'text-zinc-300 hover:bg-white/[0.08]'
                                }`}
                              >
                                <p>{opt.label}</p>
                                <p
                                  className={`text-[10px] mt-0.5 ${
                                    active ? 'text-rose-100' : 'text-zinc-500'
                                  }`}
                                >
                                  {opt.description}
                                </p>
                              </button>
                            );
                          })}
                        </div>

                        <label className="block pt-2 border-t border-white/[0.08] space-y-1.5">
                          <span className="text-[11px] text-zinc-400">
                            Volumen de fondo (independiente de la voz)
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={musicVolume}
                            onChange={(e) => setMusicVolume(Number(e.target.value))}
                            className="w-full accent-rose-500"
                          />
                        </label>
                      </div>
                    )}
                  </div>

                  {/* Spanish Male Voice selector dropdown */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        setShowVoiceMenu((v) => !v);
                        setShowMusicMenu(false);
                      }}
                      aria-label="Seleccionar voz en español"
                      className="min-h-[40px] px-2.5 sm:px-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.08] text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {isMuted ? (
                        <VolumeX className="w-4 h-4 text-rose-400" aria-hidden="true" />
                      ) : (
                        <Volume2 className="w-4 h-4" aria-hidden="true" />
                      )}
                      <span className="hidden md:inline max-w-[120px] truncate">
                        {isMuted
                          ? 'Silenciado'
                          : activeVoice
                            ? activeVoice.name
                            : 'Voz español'}
                      </span>
                    </button>

                    {showVoiceMenu && (
                      <div className="absolute right-0 bottom-12 w-72 max-h-80 overflow-y-auto rounded-2xl bg-[#11131c]/98 backdrop-blur-xl border border-white/15 shadow-2xl p-3.5 z-50">
                        <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-white/[0.08]">
                          <span className="text-xs font-semibold text-white">
                            Voz del narrador
                          </span>
                          <button
                            type="button"
                            onClick={() => setIsMuted((m) => !m)}
                            className="text-xs font-medium text-rose-400 hover:text-rose-300 cursor-pointer"
                          >
                            {isMuted ? 'Activar' : 'Silenciar'}
                          </button>
                        </div>

                        <label className="flex items-center justify-between gap-2 text-xs text-zinc-300 pb-2.5 mb-2.5 border-b border-white/[0.08] cursor-pointer">
                          <span>Tono documental grave (0.91)</span>
                          <input
                            type="checkbox"
                            checked={deepPitch}
                            onChange={(e) => setDeepPitch(e.target.checked)}
                            className="accent-rose-600 w-4 h-4"
                          />
                        </label>

                        {voices.length === 0 ? (
                          <p className="text-xs text-zinc-400 py-2">
                            Se usará la voz predeterminada en español del navegador.
                          </p>
                        ) : (
                          <div className="space-y-1">
                            {voices.slice(0, 14).map((v) => {
                              const active = v.voiceURI === selectedVoiceURI;
                              return (
                                <button
                                  key={v.voiceURI}
                                  type="button"
                                  onClick={() => {
                                    setSelectedVoiceURI(v.voiceURI);
                                    setIsMuted(false);
                                    setShowVoiceMenu(false);
                                  }}
                                  className={`w-full text-left px-2.5 py-2 rounded-xl text-xs transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                                    active
                                      ? 'bg-rose-600 text-white font-medium'
                                      : 'text-zinc-300 hover:bg-white/[0.08]'
                                  }`}
                                >
                                  <span className="truncate">
                                    {v.name}
                                    {v.isMaleLikely ? ' · M' : ''}
                                  </span>
                                  <span
                                    className={`text-[10px] shrink-0 ${
                                      active ? 'text-rose-100' : 'text-zinc-500'
                                    }`}
                                  >
                                    {v.lang}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => void toggleFullscreen()}
                    aria-label={
                      isFullscreen
                        ? 'Salir de pantalla completa'
                        : 'Pantalla completa'
                    }
                    className="min-w-[40px] min-h-[40px] rounded-xl bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.08] text-zinc-200 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    {isFullscreen ? (
                      <Minimize2 className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Maximize2 className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Studio Timeline / Storyboard Scenes Grid */}
        <section aria-label="Línea de tiempo de escenas" className="pb-10">
          <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
            <div>
              <h2 className="font-display text-lg sm:text-xl font-bold text-white">
                Línea de tiempo y guion
              </h2>
              <p className="text-xs sm:text-sm text-zinc-400">
                Haz clic en cualquier escena para saltar o regenera su imagen antes de exportar.
              </p>
            </div>
            <span className="text-xs text-zinc-400 tabular-nums">
              {loadedCount} de {project.scenes.length} imágenes listas ·{' '}
              {isVertical ? '576×1024' : '1024×576'} · Caché IndexedDB
            </span>
          </div>

          <div
            className={`grid gap-4 ${
              isVertical
                ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
                : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3'
            }`}
          >
            {project.scenes.map((scene, idx) => {
              const isActive = idx === currentIndex && !isFinished;
              const imgUrl = sceneUrls[idx] ?? '';
              const st: PlayerImageState = imageStates[idx] ?? 'loading';
              const promptOpen = expandedPromptIdx === idx;

              return (
                <article
                  key={scene.index}
                  className={`studio-glass rounded-xl overflow-hidden flex flex-col transition-all ${
                    isActive
                      ? 'border-rose-500/80 ring-1 ring-rose-500/40'
                      : 'hover:border-white/20'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => goToScene(idx, true)}
                    className={`relative w-full bg-zinc-950 overflow-hidden text-left cursor-pointer ${
                      isVertical ? 'aspect-[9/16]' : 'aspect-video'
                    }`}
                  >
                    {st !== 'error' && imgUrl ? (
                      <img
                        src={imgUrl}
                        alt={scene.title}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div
                        className={`w-full h-full bg-gradient-to-br ${stylePreset.fallbackGradient} flex flex-col items-center justify-center gap-1.5 text-xs text-zinc-300 px-3 text-center`}
                      >
                        {st === 'loading' ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin text-rose-400" />
                            <span>En cola AI Horde...</span>
                          </>
                        ) : (
                          <span>Sin imagen</span>
                        )}
                      </div>
                    )}
                    <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/85 to-transparent" />
                    <span className="absolute bottom-2 left-2.5 text-[11px] font-mono text-zinc-100 tabular-nums">
                      #{scene.index} · {scene.timestampLabel}
                    </span>
                  </button>

                  <div className="p-3.5 flex-1 flex flex-col justify-between gap-2.5">
                    <div>
                      <p className="text-xs font-semibold text-white line-clamp-1">
                        {scene.title}
                      </p>
                      <p className="text-xs text-zinc-400 mt-1 line-clamp-3 leading-relaxed">
                        {scene.narration}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedPromptIdx(promptOpen ? null : idx)
                        }
                        className="text-[11px] text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {promptOpen ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                        Prompt
                      </button>

                      <button
                        type="button"
                        disabled={st === 'loading'}
                        onClick={() => void regenerateSceneImage(idx)}
                        className="text-[11px] font-medium text-rose-300 hover:text-rose-200 disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${st === 'loading' ? 'animate-spin' : ''}`}
                        />
                        Regenerar
                      </button>
                    </div>

                    {promptOpen && (
                      <p className="text-[11px] text-zinc-400 bg-black/40 rounded-lg p-2 border border-white/[0.06] leading-relaxed break-words">
                        {scene.imagePromptEn}
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      </main>

      {/* Export .webm Modal */}
      {showExportModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Exportar video WebM"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
        >
          <div className="studio-glass rounded-2xl max-w-xl w-full p-5 sm:p-6 space-y-5 my-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-bold text-white">
                  Descargar Video (.webm)
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5 tabular-nums">
                  {isVertical ? 'Vertical 720×1280 (9:16)' : 'Horizontal 1280×720 (16:9)'} · 30 fps
                  · Crossfade 0.8 s · Viñeta y partículas
                </p>
              </div>
              <button
                type="button"
                onClick={closeExportDialog}
                aria-label="Cerrar"
                className="w-9 h-9 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isBackgroundGenerating && !isExporting && (
              <div className="rounded-xl bg-amber-950/50 border border-amber-500/35 p-3 text-xs text-amber-200 flex items-start gap-2">
                <Loader2 className="w-4 h-4 animate-spin shrink-0 mt-0.5" />
                <span>
                  Aún se están generando imágenes en segundo plano ({loadedCount}/
                  {project.scenes.length} listas). Puedes esperar a que terminen o grabar ahora
                  usando el fondo del estilo en las faltantes.
                </span>
              </div>
            )}

            {exportError && (
              <div className="rounded-xl bg-rose-950/60 border border-rose-500/40 p-3 text-xs text-rose-100 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{exportError}</span>
              </div>
            )}

            {!isExporting && !exportResult && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Pista de audio del video
                  </p>
                  <div className="space-y-2">
                    {(
                      [
                        {
                          id: 'auto-voice' as const,
                          title: 'Voz narrador IA + música ambiental',
                          desc: `Sintetiza la narración en español y mezcla "${activeMoodLabel}". Si se agota la cuota, usa la música ambiental.`,
                        },
                        {
                          id: 'ambient-only' as const,
                          title: 'Solo música ambiental (rápido)',
                          desc: `Graba las imágenes, subtítulos y "${
                            musicMood === 'none' ? 'Suspenso / Tensión' : activeMoodLabel
                          }".`,
                        },
                        {
                          id: 'custom-file' as const,
                          title: 'Subir mi propio audio (.mp3 / .wav)',
                          desc: 'Sincroniza las escenas con tu locución grabada.',
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setExportAudioMode(opt.id)}
                        className={`w-full text-left rounded-xl p-3 border transition-colors cursor-pointer ${
                          exportAudioMode === opt.id
                            ? 'bg-rose-600/15 border-rose-500/70'
                            : 'bg-black/35 border-white/[0.08] hover:border-white/20'
                        }`}
                      >
                        <p className="text-sm font-semibold text-white">{opt.title}</p>
                        <p className="text-xs text-zinc-400 mt-0.5">{opt.desc}</p>
                      </button>
                    ))}
                  </div>
                </div>

                {exportAudioMode === 'auto-voice' && (
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-zinc-300">
                      Voz para la grabación
                    </span>
                    <select
                      value={exportTtsVoice}
                      onChange={(e) =>
                        setExportTtsVoice(e.target.value as 'Charon' | 'Fenrir' | 'Puck')
                      }
                      className="w-full rounded-xl bg-black/55 border border-white/[0.1] px-3 py-2 text-sm text-white"
                    >
                      <option value="Charon">Charon · Masculina grave documental</option>
                      <option value="Fenrir">Fenrir · Masculina profunda épica</option>
                      <option value="Puck">Puck · Narrativa dinámica</option>
                    </select>
                  </label>
                )}

                {exportAudioMode === 'custom-file' && (
                  <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 hover:border-rose-400/60 bg-black/35 p-4 text-xs text-zinc-300 cursor-pointer">
                    <Upload className="w-4 h-4 text-rose-400" />
                    <span>
                      {customAudioFile
                        ? customAudioFile.name
                        : 'Seleccionar archivo .mp3, .wav o .m4a'}
                    </span>
                    <input
                      type="file"
                      accept="audio/*"
                      className="hidden"
                      onChange={(e) => setCustomAudioFile(e.target.files?.[0] ?? null)}
                    />
                  </label>
                )}

                <label className="flex items-center justify-between gap-3 rounded-xl bg-black/35 border border-white/[0.08] px-3.5 py-2.5 text-xs text-zinc-200 cursor-pointer">
                  <span>
                    Incluir subtítulos ({subtitleStyle === 'glass' ? 'Glass' : 'Borde negro'})
                  </span>
                  <input
                    type="checkbox"
                    checked={exportSubtitles}
                    onChange={(e) => setExportSubtitles(e.target.checked)}
                    className="accent-rose-500 w-4 h-4"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => void startWebmExport()}
                  className="w-full min-h-[46px] rounded-xl bg-gradient-to-r from-rose-600 to-rose-500 hover:from-rose-500 hover:to-rose-400 text-sm font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Iniciar grabación (.webm)
                </button>
              </div>
            )}

            {isExporting && (
              <div className="space-y-4">
                <div className="flex justify-center">
                  <canvas
                    ref={exportPreviewCanvasRef}
                    width={isVertical ? 270 : 480}
                    height={isVertical ? 480 : 270}
                    className={`rounded-xl bg-black border border-white/10 ${
                      isVertical ? 'h-60 w-auto' : 'w-full aspect-video'
                    }`}
                  />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-zinc-300 tabular-nums">
                    <span className="truncate pr-2">
                      {exportProgress?.label || 'Preparando grabación...'}
                    </span>
                    <span className="font-semibold shrink-0">
                      {exportProgress?.percent ?? 0}%
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-white/[0.08] rounded-full overflow-hidden">
                    <div
                      style={{ width: `${exportProgress?.percent ?? 0}%` }}
                      className="h-full bg-rose-500 transition-[width] duration-200"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeExportDialog}
                  className="w-full min-h-[40px] rounded-xl bg-white/[0.07] hover:bg-white/[0.13] text-xs font-medium text-zinc-200 cursor-pointer"
                >
                  Cancelar grabación
                </button>
              </div>
            )}

            {exportResult && !isExporting && (
              <div className="space-y-4 text-center py-2">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="font-display text-lg font-bold text-white">
                    ¡Video listo y descargado!
                  </h3>
                  <p className="text-xs text-zinc-400 mt-1 tabular-nums">
                    {exportResult.filename} ·{' '}
                    {(exportResult.blob.size / (1024 * 1024)).toFixed(1)} MB
                  </p>
                  {exportResult.audioFallbackUsed && (
                    <p className="text-xs text-amber-300 mt-2">
                      Nota: se utilizó la música ambiental generada porque la cuota de voz TTS del
                      servidor no estuvo disponible.
                    </p>
                  )}
                </div>
                <div className="flex items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      triggerBlobDownload(exportResult.blob, exportResult.filename)
                    }
                    className="min-h-[42px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs sm:text-sm font-semibold text-white inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    Descargar de nuevo
                  </button>
                  <button
                    type="button"
                    onClick={closeExportDialog}
                    className="min-h-[42px] px-4 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs sm:text-sm font-medium text-zinc-200 cursor-pointer"
                  >
                    Volver al reproductor
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
