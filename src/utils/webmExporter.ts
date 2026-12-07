import { getStylePreset } from '../data/presets';
import type {
  AmbientMusicMood,
  CameraMotion,
  SubtitleStyleMode,
  VideoProject,
} from '../types/story';
import { startAmbientGraph } from './ambientMusic';
import {
  buildSubtitleCues,
  getActiveSubtitleState,
  type ActiveSubtitleState,
} from './subtitles';

export type ExportAudioMode = 'auto-voice' | 'ambient-only' | 'custom-file';

export type ExportStage =
  | 'images'
  | 'audio'
  | 'recording'
  | 'finalizing';

export interface ExportProgress {
  stage: ExportStage;
  percent: number;
  label: string;
  currentSceneIndex?: number;
  totalScenes: number;
  audioFallbackUsed: boolean;
}

export interface ExportOptions {
  project: VideoProject;
  sceneUrlOverrides: Record<number, string>;
  includeSubtitles: boolean;
  subtitleStyle?: SubtitleStyleMode;
  audioMode: ExportAudioMode;
  musicMood?: AmbientMusicMood;
  musicVolume?: number; // 0..1
  customAudioFile?: File | null;
  ttsVoiceName?: 'Charon' | 'Kore' | 'Puck' | 'Fenrir' | 'Zephyr';
  previewCanvas?: HTMLCanvasElement | null;
  signal: AbortSignal;
  onProgress: (progress: ExportProgress) => void;
}

export interface ExportResult {
  blob: Blob;
  filename: string;
  mimeType: string;
  audioFallbackUsed: boolean;
  usedTtsCount: number;
}

const FPS = 30;
const CROSSFADE_SEC = 0.8;

interface ExportParticle {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  alpha: number;
  phase: number;
  warm: boolean;
}

function createExportParticles(count: number): ExportParticle[] {
  return Array.from({ length: count }, (_, i) => {
    const seed = Math.sin(i * 127.1 + 311.7) * 43758.5453;
    const rand1 = seed - Math.floor(seed);
    const seed2 = Math.sin(i * 269.5 + 183.3) * 43758.5453;
    const rand2 = seed2 - Math.floor(seed2);
    return {
      x: rand1,
      y: rand2,
      r: 1.1 + (i % 4) * 0.65,
      vx: (rand1 - 0.5) * 0.008,
      vy: -(0.005 + rand2 * 0.01),
      alpha: 0.09 + (i % 5) * 0.038,
      phase: i * 1.37,
      warm: i % 3 === 0,
    };
  });
}

function drawVignetteAndParticles(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  particles: ExportParticle[],
  elapsedSec: number
) {
  // Subtle floating dust/light motes
  ctx.save();
  for (const p of particles) {
    const px =
      ((((p.x + p.vx * elapsedSec + Math.sin(elapsedSec * 0.45 + p.phase) * 0.006) % 1) +
        1) %
        1) *
      width;
    const py = ((((p.y + p.vy * elapsedSec) % 1) + 1) % 1) * height;
    const twinkle = 0.6 + 0.4 * Math.sin(elapsedSec * 1.15 + p.phase);
    const a = p.alpha * twinkle;
    ctx.beginPath();
    ctx.arc(px, py, p.r, 0, Math.PI * 2);
    ctx.fillStyle = p.warm
      ? `rgba(255, 226, 200, ${a.toFixed(3)})`
      : `rgba(255, 255, 255, ${a.toFixed(3)})`;
    ctx.fill();
  }
  ctx.restore();

  // Dark cinematic radial vignette around edges
  const cx = width / 2;
  const cy = height / 2;
  const innerR = Math.min(width, height) * 0.34;
  const outerR = Math.hypot(cx, cy) * 1.05;
  const vignette = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(0.65, 'rgba(0, 0, 0, 0.16)');
  vignette.addColorStop(1, 'rgba(0, 0, 0, 0.56)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);
}

function pickWebmMimeType(): string {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Tu navegador no soporta grabación MediaRecorder.');
  }
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function slugifyFilename(title: string, isVertical: boolean): string {
  const clean = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 54);
  return `${clean || 'cinestudio-video'}-${isVertical ? '9x16' : '16x9'}.webm`;
}

function loadImageElement(src: string, timeoutMs = 25000): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => {
      reject(new Error('Tiempo de espera agotado al cargar imagen.'));
    }, timeoutMs);

    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error('No se pudo cargar la imagen.'));
    };
    img.src = src;
  });
}

async function loadCorsSafeSceneImage(
  remoteUrl: string,
  fallbackLocalUrl: string
): Promise<HTMLImageElement | null> {
  if (!remoteUrl) {
    try {
      return await loadImageElement(fallbackLocalUrl, 10000);
    } catch {
      return null;
    }
  }

  // Proxy remote https AI Horde R2 URLs through same-origin endpoint so canvas is never tainted
  const target =
    remoteUrl.startsWith('https://') && !remoteUrl.startsWith(window.location.origin)
      ? `/api/proxy-image?url=${encodeURIComponent(remoteUrl)}`
      : remoteUrl;

  try {
    return await loadImageElement(target, 28000);
  } catch {
    try {
      return await loadImageElement(fallbackLocalUrl, 10000);
    } catch {
      return null;
    }
  }
}

function drawCoverImageWithKenBurns(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  img: HTMLImageElement | null,
  motion: CameraMotion,
  progress: number,
  alpha: number
) {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));

  if (!img || img.naturalWidth === 0 || img.naturalHeight === 0) {
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, '#111827');
    grad.addColorStop(1, '#060608');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    return;
  }

  const t = Math.max(0, Math.min(1, progress));
  const eased = 1 - Math.pow(1 - t, 1.35);

  let scale = 1.0;
  let offsetX = 0;
  let offsetY = 0;

  switch (motion) {
    case 'zoom-in':
      scale = 1.0 + 0.13 * eased;
      offsetY = -0.012 * eased;
      break;
    case 'zoom-out':
      scale = 1.14 - 0.13 * eased;
      offsetY = -0.01 * (1 - eased);
      break;
    case 'pan-left':
      scale = 1.12;
      offsetX = 0.025 - 0.05 * t;
      offsetY = -0.005 * t;
      break;
    case 'pan-right':
      scale = 1.12;
      offsetX = -0.025 + 0.05 * t;
      offsetY = 0.005 * (t - 0.5);
      break;
  }

  const imgAspect = img.naturalWidth / img.naturalHeight;
  const canvasAspect = width / height;

  let drawW = width;
  let drawH = height;
  if (imgAspect > canvasAspect) {
    drawH = height;
    drawW = height * imgAspect;
  } else {
    drawW = width;
    drawH = width / imgAspect;
  }

  drawW *= scale;
  drawH *= scale;

  const dx = (width - drawW) / 2 + offsetX * width;
  const dy = (height - drawH) / 2 + offsetY * height;

  ctx.drawImage(img, dx, dy, drawW, drawH);
  ctx.restore();
}

interface WrappedWordLine {
  words: Array<{ text: string; globalIdx: number }>;
  totalWidth: number;
}

function wrapWordsIntoLines(
  ctx: CanvasRenderingContext2D,
  words: string[],
  maxWidth: number
): WrappedWordLine[] {
  const spaceW = ctx.measureText(' ').width;
  const lines: WrappedWordLine[] = [];
  let current: Array<{ text: string; globalIdx: number }> = [];
  let currentW = 0;

  words.forEach((word, idx) => {
    const w = ctx.measureText(word).width;
    const nextW = current.length === 0 ? w : currentW + spaceW + w;
    if (nextW <= maxWidth || current.length === 0) {
      current.push({ text: word, globalIdx: idx });
      currentW = nextW;
    } else {
      lines.push({ words: current, totalWidth: currentW });
      current = [{ text: word, globalIdx: idx }];
      currentW = w;
    }
  });
  if (current.length > 0) {
    lines.push({ words: current, totalWidth: currentW });
  }
  return lines.slice(0, 3);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawSubtitles(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: ActiveSubtitleState | null,
  style: SubtitleStyleMode,
  isVertical: boolean
) {
  if (!state || state.cue.words.length === 0) return;

  const scrimH = isVertical ? 380 : 230;
  const scrim = ctx.createLinearGradient(0, height - scrimH, 0, height);
  scrim.addColorStop(0, 'rgba(0, 0, 0, 0)');
  scrim.addColorStop(0.55, 'rgba(0, 0, 0, 0.42)');
  scrim.addColorStop(1, 'rgba(0, 0, 0, 0.8)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, height - scrimH, width, scrimH);

  ctx.save();
  const fontSize = isVertical ? 36 : 40;
  ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const maxTextWidth = isVertical ? width - 96 : width - 180;
  const lines = wrapWordsIntoLines(ctx, state.cue.words, maxTextWidth);
  const lineHeight = isVertical ? 48 : 52;
  const bottomMargin = isVertical ? 140 : 48;
  const totalHeight = lines.length * lineHeight;
  const startY = height - bottomMargin - totalHeight + lineHeight / 2;
  const spaceW = ctx.measureText(' ').width;

  if (style === 'glass') {
    const widest = Math.max(...lines.map((l) => l.totalWidth));
    const padX = isVertical ? 26 : 32;
    const padY = 16;
    const boxW = Math.min(width - 48, widest + padX * 2);
    const boxH = totalHeight + padY * 2 - 6;
    const boxX = (width - boxW) / 2;
    const boxY = startY - lineHeight / 2 - padY + 3;

    drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 16);
    ctx.fillStyle = 'rgba(10, 11, 16, 0.72)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.stroke();
  }

  lines.forEach((line, lineIdx) => {
    const y = startY + lineIdx * lineHeight;
    let cursorX = (width - line.totalWidth) / 2;

    line.words.forEach((wordObj, wIdx) => {
      const isActive = wordObj.globalIdx === state.activeWordIndex;
      const wordW = ctx.measureText(wordObj.text).width;

      if (style === 'outline') {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 4;
        ctx.lineWidth = isVertical ? 8 : 9;
        ctx.strokeStyle = '#000000';
        ctx.strokeText(wordObj.text, cursorX, y);

        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.fillStyle = isActive ? '#fda4af' : '#ffffff';
        ctx.fillText(wordObj.text, cursorX, y);
      } else {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
        ctx.shadowBlur = 6;
        ctx.shadowOffsetY = 2;
        ctx.fillStyle = isActive ? '#fda4af' : 'rgba(244, 244, 245, 0.94)';
        ctx.fillText(wordObj.text, cursorX, y);
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
      }

      cursorX += wordW + (wIdx < line.words.length - 1 ? spaceW : 0);
    });
  });

  ctx.restore();
}

export async function exportProjectToWebm(
  options: ExportOptions
): Promise<ExportResult> {
  const {
    project,
    sceneUrlOverrides,
    includeSubtitles,
    subtitleStyle = 'outline',
    audioMode,
    musicMood = 'suspenso',
    musicVolume = 0.35,
    customAudioFile,
    ttsVoiceName = 'Charon',
    previewCanvas,
    signal,
    onProgress,
  } = options;

  const isVertical = project.aspectRatio === '9:16';
  const WIDTH = isVertical ? 720 : 1280;
  const HEIGHT = isVertical ? 1280 : 720;

  const totalScenes = project.scenes.length;
  const stylePreset = getStylePreset(project.styleId);
  const mimeType = pickWebmMimeType();

  const checkAbort = () => {
    if (signal.aborted) {
      throw new DOMException('Exportación cancelada.', 'AbortError');
    }
  };

  // Phase 1: Load CORS-safe scene images
  const loadedImages: Array<HTMLImageElement | null> = [];
  for (let i = 0; i < totalScenes; i++) {
    checkAbort();
    onProgress({
      stage: 'images',
      percent: Math.round((i / totalScenes) * 28),
      label: `Preparando imagen ${i + 1} de ${totalScenes}...`,
      currentSceneIndex: i,
      totalScenes,
      audioFallbackUsed: false,
    });
    const url = sceneUrlOverrides[i] ?? project.scenes[i].imageUrl;
    const img = await loadCorsSafeSceneImage(url, stylePreset.imageUrl);
    loadedImages.push(img);
  }

  checkAbort();

  // Phase 2: Prepare Web Audio context & narration buffers
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx();
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }
  const audioDest = audioCtx.createMediaStreamDestination();

  const sceneAudioBuffers: Array<AudioBuffer | null> = new Array(totalScenes).fill(null);
  let customAudioBuffer: AudioBuffer | null = null;
  let audioFallbackUsed = false;
  let usedTtsCount = 0;

  try {
    if (audioMode === 'custom-file' && customAudioFile) {
      onProgress({
        stage: 'audio',
        percent: 32,
        label: 'Cargando pista de audio personalizada...',
        totalScenes,
        audioFallbackUsed: false,
      });
      const arrBuf = await customAudioFile.arrayBuffer();
      customAudioBuffer = await audioCtx.decodeAudioData(arrBuf);
    } else if (audioMode === 'auto-voice') {
      let ttsDisabled = false;
      for (let i = 0; i < totalScenes; i++) {
        checkAbort();
        if (ttsDisabled) {
          audioFallbackUsed = true;
          continue;
        }
        onProgress({
          stage: 'audio',
          percent: 28 + Math.round((i / totalScenes) * 22),
          label: `Sintetizando voz en español (${i + 1}/${totalScenes})...`,
          currentSceneIndex: i,
          totalScenes,
          audioFallbackUsed,
        });

        try {
          const res = await fetch('/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: project.scenes[i].narration,
              voiceName: ttsVoiceName,
            }),
            signal,
          });
          if (!res.ok) {
            if (res.status === 429 || res.status === 403) {
              ttsDisabled = true;
            }
            audioFallbackUsed = true;
            continue;
          }
          const wavArr = await res.arrayBuffer();
          const decoded = await audioCtx.decodeAudioData(wavArr);
          sceneAudioBuffers[i] = decoded;
          usedTtsCount++;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            throw err;
          }
          audioFallbackUsed = true;
          ttsDisabled = true;
        }
      }
    }

    checkAbort();

    const sceneDurations: number[] = project.scenes.map((scene, idx) => {
      const buf = sceneAudioBuffers[idx];
      if (buf && buf.duration > 0.5) {
        return buf.duration + 0.45;
      }
      if (customAudioBuffer) {
        const totalEst = project.scenes.reduce((a, s) => a + s.estimatedSeconds, 0);
        return (scene.estimatedSeconds / Math.max(1, totalEst)) * customAudioBuffer.duration;
      }
      return Math.max(6, scene.estimatedSeconds);
    });

    const sceneStarts: number[] = [];
    let totalDurationSec = 0;
    for (let i = 0; i < totalScenes; i++) {
      sceneStarts.push(totalDurationSec);
      totalDurationSec += sceneDurations[i];
    }

    const subtitleCueSets = project.scenes.map((s) =>
      buildSubtitleCues(s.narration)
    );
    const particles = createExportParticles(isVertical ? 28 : 34);

    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('No se pudo inicializar el lienzo 2D para grabar.');
    }

    if (previewCanvas) {
      previewCanvas.width = isVertical ? 270 : 480;
      previewCanvas.height = isVertical ? 480 : 270;
    }
    const previewCtx = previewCanvas ? previewCanvas.getContext('2d') : null;

    const videoStream = canvas.captureStream(FPS);
    const combinedStream = new MediaStream([
      ...videoStream.getVideoTracks(),
      ...audioDest.stream.getAudioTracks(),
    ]);

    const recorder = new MediaRecorder(
      combinedStream,
      mimeType
        ? { mimeType, videoBitsPerSecond: 4_500_000, audioBitsPerSecond: 128_000 }
        : { videoBitsPerSecond: 4_500_000 }
    );

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    const stopPromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => {
        const finalType = mimeType || 'video/webm';
        resolve(new Blob(chunks, { type: finalType }));
      };
      recorder.onerror = () => {
        reject(new Error('Ocurrió un error al codificar el archivo .webm.'));
      };
    });

    // Mix selected procedural ambient music mood into export
    const hasSpokenAudio = usedTtsCount > 0 || Boolean(customAudioBuffer);
    const effectiveMood: AmbientMusicMood =
      audioMode === 'ambient-only' && musicMood === 'none'
        ? 'suspenso'
        : musicMood;
    const effectiveVol = hasSpokenAudio
      ? Math.max(0.05, musicVolume * 0.55)
      : Math.max(0.28, musicVolume);
    const ambientGraph = startAmbientGraph(
      audioCtx,
      audioDest,
      effectiveMood,
      effectiveVol
    );

    // Schedule spoken audio tracks aligned to timeline start
    const audioStart = audioCtx.currentTime + 0.08;
    const activeSources: AudioBufferSourceNode[] = [];

    if (customAudioBuffer) {
      const src = audioCtx.createBufferSource();
      src.buffer = customAudioBuffer;
      src.connect(audioDest);
      src.start(audioStart);
      activeSources.push(src);
    } else {
      for (let i = 0; i < totalScenes; i++) {
        const buf = sceneAudioBuffers[i];
        if (!buf) continue;
        const src = audioCtx.createBufferSource();
        src.buffer = buf;
        src.connect(audioDest);
        src.start(audioStart + sceneStarts[i] + 0.12);
        activeSources.push(src);
      }
    }

    recorder.start(250);
    const wallStart = performance.now();

    const cleanupAudio = () => {
      ambientGraph.stop();
      activeSources.forEach((s) => {
        try {
          s.stop();
        } catch {
          // Ignore
        }
      });
    };

    await new Promise<void>((resolve, reject) => {
      let lastProgressEmit = 0;

      const tick = () => {
        if (signal.aborted) {
          cleanupAudio();
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
          reject(new DOMException('Exportación cancelada.', 'AbortError'));
          return;
        }

        const elapsedSec = (performance.now() - wallStart) / 1000;
        if (elapsedSec >= totalDurationSec) {
          resolve();
          return;
        }

        let activeIdx = totalScenes - 1;
        for (let i = 0; i < totalScenes; i++) {
          if (elapsedSec < sceneStarts[i] + sceneDurations[i]) {
            activeIdx = i;
            break;
          }
        }

        const localSec = elapsedSec - sceneStarts[activeIdx];
        const dur = sceneDurations[activeIdx];
        const localProgress = Math.max(0, Math.min(1, localSec / dur));
        const scene = project.scenes[activeIdx];

        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, WIDTH, HEIGHT);

        // Smooth 0.8s crossfade between scenes
        if (activeIdx > 0 && localSec < CROSSFADE_SEC) {
          const prevScene = project.scenes[activeIdx - 1];
          const fadeRatio = localSec / CROSSFADE_SEC;
          drawCoverImageWithKenBurns(
            ctx,
            WIDTH,
            HEIGHT,
            loadedImages[activeIdx - 1],
            prevScene.cameraMotion,
            1,
            1
          );
          drawCoverImageWithKenBurns(
            ctx,
            WIDTH,
            HEIGHT,
            loadedImages[activeIdx],
            scene.cameraMotion,
            localProgress,
            fadeRatio
          );
        } else {
          drawCoverImageWithKenBurns(
            ctx,
            WIDTH,
            HEIGHT,
            loadedImages[activeIdx],
            scene.cameraMotion,
            localProgress,
            1
          );
        }

        // Cinematic vignette + subtle dust/light particles
        drawVignetteAndParticles(ctx, WIDTH, HEIGHT, particles, elapsedSec);

        // Synchronized 6-8 word subtitles with active word highlight
        if (includeSubtitles) {
          const subState = getActiveSubtitleState(
            subtitleCueSets[activeIdx],
            localProgress,
            null
          );
          drawSubtitles(ctx, WIDTH, HEIGHT, subState, subtitleStyle, isVertical);
        }

        if (previewCanvas && previewCtx) {
          previewCtx.drawImage(
            canvas,
            0,
            0,
            previewCanvas.width,
            previewCanvas.height
          );
        }

        const now = performance.now();
        if (now - lastProgressEmit > 200) {
          lastProgressEmit = now;
          const recordPct = 50 + Math.round((elapsedSec / totalDurationSec) * 47);
          onProgress({
            stage: 'recording',
            percent: Math.min(97, recordPct),
            label: `Grabando escena ${activeIdx + 1} de ${totalScenes} (${Math.ceil(
              totalDurationSec - elapsedSec
            )} s restantes)...`,
            currentSceneIndex: activeIdx,
            totalScenes,
            audioFallbackUsed,
          });
        }

        window.setTimeout(tick, Math.round(1000 / FPS));
      };

      tick();
    });

    onProgress({
      stage: 'finalizing',
      percent: 99,
      label: 'Empaquetando archivo .webm...',
      totalScenes,
      audioFallbackUsed,
    });

    cleanupAudio();
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    const blob = await stopPromise;
    videoStream.getTracks().forEach((t) => t.stop());

    return {
      blob,
      filename: slugifyFilename(project.title, isVertical),
      mimeType: mimeType || 'video/webm',
      audioFallbackUsed,
      usedTtsCount,
    };
  } finally {
    try {
      await audioCtx.close();
    } catch {
      // Ignore
    }
  }
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}
