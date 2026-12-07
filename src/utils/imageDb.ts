import type { VideoProject } from '../types/story';

const DB_NAME = 'cinestudio_ai_images_v1';
const DB_VERSION = 2;
const STORE_NAME = 'scene_images';
const JOBS_STORE_NAME = 'generation_jobs';

export type GenerationJobStatus = 'generando' | 'parcial' | 'completado';

export interface GenerationJobRecord {
  projectId: string;
  estado: GenerationJobStatus;
  project: VideoProject;
  completedIndices: number[];
  failedIndices: number[];
  totalScenes: number;
  updatedAt: number;
}

interface StoredSceneImage {
  key: string; // `${projectId}:${sceneIndex}`
  projectId: string;
  sceneIndex: number;
  blob: Blob;
  sizeBytes: number;
  savedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no disponible'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('projectId', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(JOBS_STORE_NAME)) {
        const jobsStore = db.createObjectStore(JOBS_STORE_NAME, {
          keyPath: 'projectId',
        });
        jobsStore.createIndex('estado', 'estado', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Error abriendo IndexedDB'));
  });
}

function makeKey(projectId: string, sceneIndex: number): string {
  return `${projectId}:${sceneIndex}`;
}

/**
 * Compresses an image Blob using an offscreen canvas (WebP with JPEG fallback)
 * to keep IndexedDB fast and lightweight on mobile devices.
 */
export async function compressImageBlob(
  blob: Blob,
  maxWidth = 1024,
  quality = 0.82
): Promise<Blob> {
  try {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('No se pudo decodificar imagen'));
        el.src = objectUrl;
      });

      const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return blob;
      ctx.drawImage(img, 0, 0, w, h);

      const webpBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/webp', quality)
      );
      if (webpBlob && webpBlob.size > 0 && webpBlob.size < blob.size * 1.15) {
        return webpBlob;
      }
      const jpgBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', quality)
      );
      if (jpgBlob && jpgBlob.size > 0 && jpgBlob.size < blob.size) {
        return jpgBlob;
      }
      return blob;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return blob;
  }
}

export async function saveSceneImageToDb(
  projectId: string,
  sceneIndex: number,
  rawBlob: Blob
): Promise<Blob> {
  const compressed = await compressImageBlob(rawBlob);
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: StoredSceneImage = {
        key: makeKey(projectId, sceneIndex),
        projectId,
        sceneIndex,
        blob: compressed,
        sizeBytes: compressed.size,
        savedAt: Date.now(),
      };
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Graceful fallback if private browsing blocks IndexedDB writes
  }
  return compressed;
}

export async function loadProjectImagesFromDb(
  projectId: string
): Promise<Record<number, string>> {
  const urls: Record<number, string> = {};
  try {
    const db = await openDb();
    const records = await new Promise<StoredSceneImage[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('projectId');
      const req = index.getAll(IDBKeyRange.only(projectId));
      req.onsuccess = () => resolve((req.result as StoredSceneImage[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    for (const rec of records) {
      if (rec.blob && rec.blob.size > 0) {
        urls[rec.sceneIndex] = URL.createObjectURL(rec.blob);
      }
    }
  } catch {
    // Ignore read errors
  }
  return urls;
}

export async function loadCoverThumbnailFromDb(
  projectId: string
): Promise<string | null> {
  try {
    const db = await openDb();
    const rec = await new Promise<StoredSceneImage | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(makeKey(projectId, 0));
      req.onsuccess = () => resolve(req.result as StoredSceneImage | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (rec?.blob && rec.blob.size > 0) {
      return URL.createObjectURL(rec.blob);
    }
    return null;
  } catch {
    return null;
  }
}

export async function deleteProjectImagesFromDb(projectId: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('projectId');
      const req = index.getAllKeys(IDBKeyRange.only(projectId));
      req.onsuccess = () => {
        const keys = req.result ?? [];
        for (const k of keys) {
          store.delete(k);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore errors
  }
}

export async function getImageCacheStats(): Promise<{
  count: number;
  totalBytes: number;
}> {
  try {
    const db = await openDb();
    const records = await new Promise<StoredSceneImage[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as StoredSceneImage[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    const totalBytes = records.reduce((acc, r) => acc + (r.sizeBytes || r.blob?.size || 0), 0);
    return { count: records.length, totalBytes };
  } catch {
    return { count: 0, totalBytes: 0 };
  }
}

export async function clearAllImageCache(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore errors
  }
}

/**
 * Persists scene-by-scene generation progress in IndexedDB (e.g. estado: "generando")
 * so interrupted movies can be resumed if the tab/app closes accidentally.
 */
export async function saveGenerationJob(
  record: GenerationJobRecord
): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(JOBS_STORE_NAME, 'readwrite');
      tx.objectStore(JOBS_STORE_NAME).put({
        ...record,
        updatedAt: Date.now(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore errors in private browsing
  }
}

export async function loadPendingGenerationJobs(): Promise<
  GenerationJobRecord[]
> {
  try {
    const db = await openDb();
    const records = await new Promise<GenerationJobRecord[]>(
      (resolve, reject) => {
        const tx = db.transaction(JOBS_STORE_NAME, 'readonly');
        const store = tx.objectStore(JOBS_STORE_NAME);
        const index = store.index('estado');
        const req = index.getAll(IDBKeyRange.only('generando'));
        req.onsuccess = () =>
          resolve((req.result as GenerationJobRecord[]) ?? []);
        req.onerror = () => reject(req.error);
      }
    );
    db.close();
    return records
      .filter((r) => r && r.project && Array.isArray(r.project.scenes))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function deleteGenerationJob(projectId: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(JOBS_STORE_NAME, 'readwrite');
      tx.objectStore(JOBS_STORE_NAME).delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore errors
  }
}
