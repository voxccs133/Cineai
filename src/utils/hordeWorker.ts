import type { AspectRatioFormat } from '../types/story';
import { AI_HORDE_DEFAULT_KEY, generateHordeImage } from './aiHorde';

export interface HordeWorkerTask {
  index: number;
  promptEn: string;
}

export interface HordeWorkerStatusEvent {
  index: number;
  phase: 'queued' | 'processing' | 'downloading';
  waitTime?: number;
  queuePosition?: number;
  message?: string;
}

export interface HordeWorkerCallbacks {
  onStatus: (ev: HordeWorkerStatusEvent) => void;
  onSceneDone: (ev: { index: number; blob: Blob; remoteUrl: string }) => void;
  onSceneError: (ev: { index: number; message: string }) => void;
  onComplete: () => void;
}

/**
 * Source code for the inline Blob Web Worker.
 * Runs the strict max-2-concurrency AI Horde queue off the main thread so tab switches
 * or minimized windows don't pause/throttle polling timers.
 * Uses AbortController to immediately abort all active fetch() calls on cancel.
 */
const WORKER_SOURCE = `
const POLL_INTERVAL_MS = 3000;
const MAX_WAIT_MS = 4 * 60 * 1000;
let activeController = null;

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(new DOMException('Cancelado', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new DOMException('Cancelado', 'AbortError'));
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function base64ToBlob(rawBase64, mime) {
  const cleaned = rawBase64.includes(',') ? rawBase64.split(',')[1] : rawBase64;
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime || 'image/webp' });
}

async function downloadImageBlob(origin, rawImg, signal) {
  const trimmed = String(rawImg || '').trim();
  if (!trimmed) throw new Error('Imagen vacía.');

  if (trimmed.startsWith('data:image/')) {
    const m = /^data:(image\\/[a-zA-Z0-9+.-]+);base64,/.exec(trimmed);
    return base64ToBlob(trimmed, m ? m[1] : 'image/webp');
  }
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    return base64ToBlob(trimmed, 'image/webp');
  }

  const candidates = [
    origin + '/api/proxy-image?url=' + encodeURIComponent(trimmed),
    trimmed
  ];
  let lastErr = null;
  for (const url of candidates) {
    if (signal.aborted) throw new DOMException('Cancelado', 'AbortError');
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) {
        lastErr = new Error('HTTP ' + res.status + ' al descargar imagen');
        continue;
      }
      const blob = await res.blob();
      if (!blob || blob.size < 256) {
        lastErr = new Error('Imagen descargada vacía');
        continue;
      }
      return blob.type && blob.type.startsWith('image/')
        ? blob
        : new Blob([blob], { type: 'image/webp' });
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      lastErr = err instanceof Error ? err : new Error('Error de red al descargar');
    }
  }
  throw lastErr || new Error('No se pudo descargar la imagen.');
}

async function runSingleScene(origin, task, aspectRatio, apiKey, signal) {
  const maxAttempts = 2;
  let lastErr = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal.aborted) throw new DOMException('Cancelado', 'AbortError');
    try {
      self.postMessage({ type: 'status', index: task.index, phase: 'queued' });

      const submitRes = await fetch(origin + '/api/horde/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: task.promptEn,
          aspectRatio: aspectRatio,
          apiKey: apiKey
        }),
        signal
      });

      const submitData = await submitRes.json().catch(() => ({}));

      if (submitRes.status === 429) {
        self.postMessage({
          type: 'status',
          index: task.index,
          phase: 'queued',
          message: 'Esperando cupo en la cola gratuita de AI Horde...'
        });
        await sleep(6000 + attempt * 4000, signal);
        continue;
      }

      if (!submitRes.ok || !submitData.id) {
        throw new Error(submitData.error || 'No se pudo encolar la imagen en AI Horde.');
      }

      const jobId = submitData.id;
      const startedAt = Date.now();

      while (!signal.aborted) {
        await sleep(POLL_INTERVAL_MS, signal);
        if (Date.now() - startedAt > MAX_WAIT_MS) {
          throw new Error('Tiempo de espera agotado en AI Horde.');
        }

        const statusRes = await fetch(
          origin + '/api/horde/status/' + encodeURIComponent(jobId),
          { method: 'GET', signal }
        );

        if (statusRes.status === 429) {
          await sleep(4500, signal);
          continue;
        }

        const statusData = await statusRes.json().catch(() => ({}));
        if (!statusRes.ok) {
          throw new Error(statusData.error || 'Error consultando AI Horde.');
        }

        if (statusData.faulted || statusData.is_possible === false) {
          throw new Error('El nodo de AI Horde no pudo completar esta escena.');
        }

        if (statusData.done) {
          const rawImg = statusData.generations && statusData.generations[0] && statusData.generations[0].img;
          if (!rawImg) throw new Error('AI Horde terminó sin devolver imagen.');

          self.postMessage({ type: 'status', index: task.index, phase: 'downloading' });
          const blob = await downloadImageBlob(origin, rawImg, signal);
          return {
            blob,
            remoteUrl: String(rawImg).startsWith('http') ? String(rawImg) : ''
          };
        }

        self.postMessage({
          type: 'status',
          index: task.index,
          phase: (statusData.processing || 0) > 0 ? 'processing' : 'queued',
          waitTime: statusData.wait_time,
          queuePosition: statusData.queue_position
        });
      }

      throw new DOMException('Cancelado', 'AbortError');
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      lastErr = err instanceof Error ? err : new Error('Error en AI Horde.');
      if (attempt < maxAttempts - 1) {
        await sleep(4000, signal);
      }
    }
  }

  throw lastErr || new Error('No se pudo generar la imagen.');
}

self.onmessage = async (event) => {
  const data = event.data || {};
  if (data.type === 'cancel') {
    if (activeController) {
      try { activeController.abort(); } catch (_) {}
      activeController = null;
    }
    return;
  }

  if (data.type === 'start') {
    if (activeController) {
      try { activeController.abort(); } catch (_) {}
    }
    const controller = new AbortController();
    activeController = controller;
    const { origin, tasks, aspectRatio, apiKey, maxConcurrency = 2 } = data;

    let cursor = 0;
    const workerCount = Math.min(maxConcurrency, tasks.length);

    async function runWorker(workerId) {
      if (workerId > 0) {
        await sleep(650, controller.signal);
      }
      while (!controller.signal.aborted) {
        const pos = cursor++;
        if (pos >= tasks.length) break;
        const task = tasks[pos];
        try {
          const res = await runSingleScene(
            origin,
            task,
            aspectRatio,
            apiKey,
            controller.signal
          );
          if (!controller.signal.aborted) {
            self.postMessage({
              type: 'scene-done',
              index: task.index,
              blob: res.blob,
              remoteUrl: res.remoteUrl
            });
          }
        } catch (err) {
          if (err && err.name === 'AbortError') return;
          if (!controller.signal.aborted) {
            self.postMessage({
              type: 'scene-error',
              index: task.index,
              message: err instanceof Error ? err.message : 'Error generando escena'
            });
          }
        }
      }
    }

    try {
      await Promise.all(
        Array.from({ length: workerCount }, (_, i) => runWorker(i))
      );
      if (!controller.signal.aborted) {
        self.postMessage({ type: 'complete' });
      }
    } catch (err) {
      if (!(err && err.name === 'AbortError')) {
        self.postMessage({ type: 'complete' });
      }
    } finally {
      if (activeController === controller) {
        activeController = null;
      }
    }
  }
};
`;

/**
 * Controller wrapping an inline Blob Web Worker (with immediate AbortController + terminate cancellation).
 */
export class HordeQueueWorker {
  private worker: Worker | null = null;
  private workerBlobUrl: string | null = null;
  private fallbackAbort: AbortController | null = null;
  private stopped = false;

  start(
    params: {
      tasks: HordeWorkerTask[];
      aspectRatio: AspectRatioFormat;
      apiKey?: string;
      maxConcurrency?: number;
    },
    callbacks: HordeWorkerCallbacks
  ): void {
    this.stop();
    this.stopped = false;

    const { tasks, aspectRatio, apiKey, maxConcurrency = 2 } = params;
    const effectiveKey = apiKey?.trim() || AI_HORDE_DEFAULT_KEY;

    if (tasks.length === 0) {
      callbacks.onComplete();
      return;
    }

    // Prefer inline Blob Web Worker for resilient background execution
    if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined') {
      try {
        const blob = new Blob([WORKER_SOURCE], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        const worker = new Worker(url);
        this.worker = worker;
        this.workerBlobUrl = url;

        worker.onmessage = (ev: MessageEvent) => {
          if (this.stopped) return;
          const msg = ev.data as
            | {
                type: 'status';
                index: number;
                phase: 'queued' | 'processing' | 'downloading';
                waitTime?: number;
                queuePosition?: number;
                message?: string;
              }
            | { type: 'scene-done'; index: number; blob: Blob; remoteUrl: string }
            | { type: 'scene-error'; index: number; message: string }
            | { type: 'complete' };

          if (msg.type === 'status') {
            callbacks.onStatus({
              index: msg.index,
              phase: msg.phase,
              waitTime: msg.waitTime,
              queuePosition: msg.queuePosition,
              message: msg.message,
            });
          } else if (msg.type === 'scene-done') {
            callbacks.onSceneDone({
              index: msg.index,
              blob: msg.blob,
              remoteUrl: msg.remoteUrl,
            });
          } else if (msg.type === 'scene-error') {
            callbacks.onSceneError({
              index: msg.index,
              message: msg.message,
            });
          } else if (msg.type === 'complete') {
            this.cleanupWorker();
            callbacks.onComplete();
          }
        };

        worker.onerror = () => {
          // If worker cannot start (strict CSP), silently fall back to main thread
          if (this.stopped) return;
          this.cleanupWorker();
          void this.runMainThreadFallback(tasks, aspectRatio, effectiveKey, maxConcurrency, callbacks);
        };

        worker.postMessage({
          type: 'start',
          origin: window.location.origin,
          tasks,
          aspectRatio,
          apiKey: effectiveKey,
          maxConcurrency,
        });
        return;
      } catch {
        this.cleanupWorker();
      }
    }

    void this.runMainThreadFallback(tasks, aspectRatio, effectiveKey, maxConcurrency, callbacks);
  }

  private async runMainThreadFallback(
    tasks: HordeWorkerTask[],
    aspectRatio: AspectRatioFormat,
    apiKey: string,
    maxConcurrency: number,
    callbacks: HordeWorkerCallbacks
  ) {
    const controller = new AbortController();
    this.fallbackAbort = controller;
    let cursor = 0;

    const runOne = async (wId: number) => {
      if (wId > 0) {
        await new Promise((r) => window.setTimeout(r, 650));
      }
      while (!controller.signal.aborted && !this.stopped) {
        const pos = cursor++;
        if (pos >= tasks.length) break;
        const task = tasks[pos];
        try {
          const res = await generateHordeImage({
            promptEn: task.promptEn,
            aspectRatio,
            apiKey,
            signal: controller.signal,
            onStatus: (st) => {
              if (this.stopped || controller.signal.aborted) return;
              if (st.phase === 'queued' || st.phase === 'processing' || st.phase === 'downloading') {
                callbacks.onStatus({
                  index: task.index,
                  phase: st.phase,
                  waitTime: st.waitTime,
                  queuePosition: st.queuePosition,
                  message: st.message,
                });
              }
            },
          });
          URL.revokeObjectURL(res.localUrl);
          if (!this.stopped && !controller.signal.aborted) {
            callbacks.onSceneDone({
              index: task.index,
              blob: res.blob,
              remoteUrl: res.remoteUrl,
            });
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          if (!this.stopped && !controller.signal.aborted) {
            callbacks.onSceneError({
              index: task.index,
              message: err instanceof Error ? err.message : 'Error generando escena',
            });
          }
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(maxConcurrency, tasks.length) }, (_, i) => runOne(i))
    );
    if (!this.stopped && !controller.signal.aborted) {
      callbacks.onComplete();
    }
  }

  /**
   * Immediately sends cancel (triggering AbortController inside Worker), terminates Worker,
   * and aborts any main-thread fallback fetch requests.
   */
  stop(): void {
    this.stopped = true;
    if (this.fallbackAbort) {
      try {
        this.fallbackAbort.abort();
      } catch {
        // Ignore
      }
      this.fallbackAbort = null;
    }
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'cancel' });
      } catch {
        // Ignore
      }
    }
    this.cleanupWorker();
  }

  private cleanupWorker(): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Ignore
      }
      this.worker = null;
    }
    if (this.workerBlobUrl) {
      try {
        URL.revokeObjectURL(this.workerBlobUrl);
      } catch {
        // Ignore
      }
      this.workerBlobUrl = null;
    }
  }
}
