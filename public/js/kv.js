// IndexedDB mínimo, compartilhado com o service worker (sw.js usa o mesmo banco).
const DB_NAME = 'cinecouple';
const STORE = 'kv';
let dbPromise = null;

function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  });
}

export async function kvGet(key) {
  try {
    return await run('readonly', (s) => s.get(key));
  } catch {
    return undefined;
  }
}

export async function kvSet(key, value) {
  try {
    await run('readwrite', (s) => s.put(value, key));
  } catch {
    /* IndexedDB indisponível: as notificações push só mostram texto genérico */
  }
}
