/**
 * Lightweight IndexedDB storage for image attachments (`noriless-media`).
 * Keeps base64 image blobs out of `localStorage` so chat history never hits
 * the 5–10 MB `localStorage` quota wall.
 */

const DB_NAME = 'noriless-media';
const STORE_NAME = 'images';
export const IDB_IMAGE_PREFIX = 'idb://';

const memoryCache = new Map<string, string>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

export function isIdbImageRef(value: string | undefined): boolean {
  return typeof value === 'string' && value.startsWith(IDB_IMAGE_PREFIX);
}

export function getCachedImage(id: string): string | null {
  return memoryCache.get(id) ?? null;
}

export function cacheImageInMemory(id: string, dataUrl: string): void {
  if (id && dataUrl && dataUrl.startsWith('data:')) {
    memoryCache.set(id, dataUrl);
  }
}

export async function putImage(id: string, dataUrl: string): Promise<boolean> {
  if (!id || !dataUrl || !dataUrl.startsWith('data:')) return false;
  memoryCache.set(id, dataUrl);
  const db = await openMediaDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const req = tx.objectStore(STORE_NAME).put(dataUrl, id);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function getImage(id: string): Promise<string | null> {
  const cached = memoryCache.get(id);
  if (cached) return cached;
  const db = await openMediaDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => {
        const val = typeof req.result === 'string' ? req.result : null;
        if (val) memoryCache.set(id, val);
        resolve(val);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteImages(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  for (const id of ids) memoryCache.delete(id);
  const db = await openMediaDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const id of ids) store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getTotalImageStorageBytes(): Promise<number> {
  const db = await openMediaDb();
  if (!db) return 0;

  return new Promise((resolve) => {
    let total = 0;
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(total);
          return;
        }
        if (typeof cursor.value === 'string') {
          total += cursor.value.length;
        }
        cursor.continue();
      };
      req.onerror = () => resolve(total);
    } catch {
      resolve(0);
    }
  });
}
