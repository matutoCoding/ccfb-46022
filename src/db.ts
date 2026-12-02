// IndexedDB 持久化：节目文档（场地/机队/图案/时间线）。
// 计划航迹不入库（由内核确定性重算）；首次启动写入内置示例节目。

const DB_NAME = 'drone-swarm-choreo';
const DB_VERSION = 1;
const STORE_SHOWS = 'shows';
const SHOW_KEY = 'main';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SHOWS)) {
        db.createObjectStore(STORE_SHOWS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

export async function loadShow<T>(): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(STORE_SHOWS, 'readonly');
      const req = tx.objectStore(STORE_SHOWS).get(SHOW_KEY);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('IndexedDB 读取失败，使用内存状态', e);
    return null;
  }
}

export async function saveShow<T>(show: T): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SHOWS, 'readwrite');
      tx.objectStore(STORE_SHOWS).put(show, SHOW_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) {
    console.warn('IndexedDB 写入失败', e);
  }
}

export async function clearShow(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SHOWS, 'readwrite');
      tx.objectStore(STORE_SHOWS).delete(SHOW_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* ignore */
  }
}
