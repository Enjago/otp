// db.js – shranjevanje v IndexedDB na telefonu (nič ne zapusti naprave).
const DB_NAME = 'poraba';
const DB_VERSION = 1;
export const STORES = ['tx', 'batches', 'rules', 'cats', 'meta'];

let dbp = null;

export function openDb() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('tx')) {
        const s = db.createObjectStore('tx', { keyPath: 'id' });
        s.createIndex('batch', 'batch');
        s.createIndex('month', 'month');
      }
      if (!db.objectStoreNames.contains('batches')) db.createObjectStore('batches', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('rules')) db.createObjectStore('rules', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('cats')) db.createObjectStore('cats', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transakcija prekinjena'));
  });
}

export async function getAll(store) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(store).objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putMany(store, values) {
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  const s = tx.objectStore(store);
  for (const v of values) s.put(v);
  return done(tx);
}

export async function deleteMany(store, keys) {
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  const s = tx.objectStore(store);
  for (const k of keys) s.delete(k);
  return done(tx);
}

// Več sprememb v eni transakciji: ops = [{ store, put: [...], del: [...] }]
export async function commit(ops) {
  const db = await openDb();
  const names = [...new Set(ops.map((o) => o.store))];
  const tx = db.transaction(names, 'readwrite');
  for (const o of ops) {
    const s = tx.objectStore(o.store);
    if (o.clear) s.clear();
    for (const k of o.del || []) s.delete(k);
    for (const v of o.put || []) s.put(v);
  }
  return done(tx);
}

export async function getMeta(k, fallback = null) {
  const all = await getAll('meta');
  const hit = all.find((m) => m.k === k);
  return hit ? hit.v : fallback;
}

export function setMeta(k, v) {
  return putMany('meta', [{ k, v }]);
}

export async function clearAll() {
  return commit(STORES.map((store) => ({ store, clear: true })));
}
