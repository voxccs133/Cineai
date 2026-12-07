import type { AspectRatioFormat } from '../types/story';

export const AI_HORDE_DEFAULT_KEY = '0000000000';
const POLL_INTERVAL_MS = 3000;
const MAX_WAIT_MS = 4 * 60 * 1000; // 4 minutes per scene safety ceiling

export interface HordeStatusUpdate {
  phase: 'submitting' | 'queued' | 'processing' | 'downloading' | 'done' | 'error';
  waitTime?: number;
  queuePosition?: number;
  message?: string;
}

export interface HordeImageResult {
  /** Local browser blob: URL that never expires or fails CORS during the session */
  localUrl: string;
  /** Original remote URL returned by AI Horde (if any) for reference */
  remoteUrl: string;
  /** Raw image Blob for persistent IndexedDB compression/storage */
  blob: Blob;
}

interface HordeStatusResponse {
  done?: boolean;
  faulted?: boolean;
  is_possible?: boolean;
  wait_time?: number;
  queue_position?: number;
  processing?: number;
  waiting?: number;
  finished?: number;
  generations?: Array<{
    img?: string;
    seed?: string;
    censored?: boolean;
    model?: string;
  }>;
  error?: string;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Cancelado', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Cancelado', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function verifyImageDecodes(url: string, timeoutMs = 15000): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(ok);
    };
    const timer = window.setTimeout(() => done(false), timeoutMs);
    const img = new Image();
    img.onload = () => done(img.naturalWidth > 0 && img.naturalHeight > 0);
    img.onerror = () => done(false);
    img.src = url;
  });
}

function base64ToBlob(rawBase64: string, mime = 'image/webp'): Blob {
  const cleaned = rawBase64.includes(',')
    ? rawBase64.split(',')[1]
    : rawBase64;
  const binary = window.atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * Downloads an image URL immediately via fetch() (preferring same-origin proxy to avoid CORS)
 * and converts it into a permanent in-memory URL.createObjectURL(blob) + raw Blob for IndexedDB.
 */
export async function downloadToLocalBlob(
  rawImg: string,
  signal?: AbortSignal
): Promise<{ localUrl: string; blob: Blob }> {
  const trimmed = rawImg.trim();

  // Case 1: Already a data URL
  if (trimmed.startsWith('data:image/')) {
    const mimeMatch = /^data:(image\/[a-zA-Z0-9+.-]+);base64,/.exec(trimmed);
    const mime = mimeMatch ? mimeMatch[1] : 'image/webp';
    const blob = base64ToBlob(trimmed, mime);
    const blobUrl = URL.createObjectURL(blob);
    const ok = await verifyImageDecodes(blobUrl);
    if (ok) return { localUrl: blobUrl, blob };
    URL.revokeObjectURL(blobUrl);
    throw new Error('La imagen base64 recibida no es válida.');
  }

  // Case 2: Raw base64 payload (some workers omit data: prefix)
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    const blob = base64ToBlob(trimmed, 'image/webp');
    const blobUrl = URL.createObjectURL(blob);
    const ok = await verifyImageDecodes(blobUrl);
    if (ok) return { localUrl: blobUrl, blob };
    URL.revokeObjectURL(blobUrl);
    throw new Error('No se pudo decodificar la imagen recibida.');
  }

  // Case 3: Remote HTTPS URL from Cloudflare R2 / AI Horde — fetch via proxy first (zero CORS issues)
  const candidates = [
    `/api/proxy-image?url=${encodeURIComponent(trimmed)}`,
    trimmed,
  ];

  let lastErr: Error | null = null;
  for (const url of candidates) {
    if (signal?.aborted) {
      throw new DOMException('Cancelado', 'AbortError');
    }
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status} al descargar imagen`);
        continue;
      }
      const blob = await res.blob();
      if (!blob || blob.size < 256) {
        lastErr = new Error('Imagen descargada vacía o corrupta');
        continue;
      }
      const typedBlob = blob.type.startsWith('image/')
        ? blob
        : new Blob([blob], { type: 'image/webp' });
      const blobUrl = URL.createObjectURL(typedBlob);
      const valid = await verifyImageDecodes(blobUrl);
      if (valid) {
        return { localUrl: blobUrl, blob: typedBlob };
      }
      URL.revokeObjectURL(blobUrl);
      lastErr = new Error('La imagen descargada no se pudo renderizar');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      lastErr = err instanceof Error ? err : new Error('Error de red al descargar imagen');
    }
  }

  throw lastErr ?? new Error('No se pudo descargar la imagen generada.');
}

export async function downloadToLocalBlobUrl(
  rawImg: string,
  signal?: AbortSignal
): Promise<string> {
  const { localUrl } = await downloadToLocalBlob(rawImg, signal);
  return localUrl;
}

/**
 * Generates a single 1024x576 image via AI Horde:
 * 1) POST /api/horde/generate (models: AlbedoBase XL, Deliberate, stable_diffusion; r2: true)
 * 2) Poll /api/horde/status/:id every 3 seconds until done === true
 * 3) Download generations[0].img via fetch() and convert to URL.createObjectURL(blob)
 */
export async function generateHordeImage(params: {
  promptEn: string;
  aspectRatio?: AspectRatioFormat;
  apiKey?: string;
  signal?: AbortSignal;
  onStatus?: (status: HordeStatusUpdate) => void;
}): Promise<HordeImageResult> {
  const { promptEn, aspectRatio = '16:9', apiKey, signal, onStatus } = params;
  const effectiveKey = apiKey?.trim() || AI_HORDE_DEFAULT_KEY;

  const maxAttempts = 2;
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Cancelado', 'AbortError');
    }

    try {
      onStatus?.({ phase: 'submitting' });

      const submitRes = await fetch('/api/horde/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: promptEn,
          aspectRatio,
          apiKey: effectiveKey,
        }),
        signal,
      });

      const submitData = (await submitRes.json().catch(() => ({}))) as {
        id?: string;
        error?: string;
        rc?: string;
      };

      if (submitRes.status === 429) {
        onStatus?.({
          phase: 'queued',
          message: 'Esperando cupo en la cola gratuita de AI Horde...',
        });
        await sleep(6000 + attempt * 4000, signal);
        continue;
      }

      if (!submitRes.ok || !submitData.id) {
        throw new Error(
          submitData.error || 'No se pudo encolar la imagen en AI Horde.'
        );
      }

      const jobId = submitData.id;
      const startedAt = Date.now();

      // Poll every 3 seconds until done === true
      while (!signal?.aborted) {
        await sleep(POLL_INTERVAL_MS, signal);

        if (Date.now() - startedAt > MAX_WAIT_MS) {
          throw new Error('Tiempo de espera agotado en AI Horde.');
        }

        const statusRes = await fetch(
          `/api/horde/status/${encodeURIComponent(jobId)}`,
          { method: 'GET', signal }
        );

        if (statusRes.status === 429) {
          await sleep(4500, signal);
          continue;
        }

        const statusData = (await statusRes
          .json()
          .catch(() => ({}))) as HordeStatusResponse;
        if (!statusRes.ok) {
          throw new Error(
            statusData.error || 'Error consultando el estado en AI Horde.'
          );
        }

        if (statusData.faulted || statusData.is_possible === false) {
          throw new Error('El nodo de AI Horde no pudo completar esta escena.');
        }

        if (statusData.done) {
          const rawImg = statusData.generations?.[0]?.img;
          if (!rawImg) {
            throw new Error('AI Horde terminó sin devolver imagen.');
          }

          onStatus?.({ phase: 'downloading' });
          const { localUrl, blob } = await downloadToLocalBlob(rawImg, signal);
          onStatus?.({ phase: 'done' });

          return {
            localUrl,
            remoteUrl: rawImg.startsWith('http') ? rawImg : '',
            blob,
          };
        }

        onStatus?.({
          phase: (statusData.processing ?? 0) > 0 ? 'processing' : 'queued',
          waitTime: statusData.wait_time,
          queuePosition: statusData.queue_position,
        });
      }

      throw new DOMException('Cancelado', 'AbortError');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      lastError = err instanceof Error ? err : new Error('Error en AI Horde.');
      if (attempt < maxAttempts - 1) {
        await sleep(4000, signal);
      }
    }
  }

  onStatus?.({
    phase: 'error',
    message: lastError?.message ?? 'Error al generar imagen',
  });
  throw lastError ?? new Error('No se pudo generar la imagen en AI Horde.');
}
