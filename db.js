// db.js – shranjevanje v IndexedDB na telefonu (nič ne zapusti naprave).
const DB_NAME = 'poraba';
const DB_VERSION = 1;
const OPEN_TIMEOUT = 10000;
export const STORES = ['tx', 'batches', 'rules', 'cats', 'meta'];

let dbp = null; // obljuba odprte povezave
let dbh = null; // odprta povezava

function forget(db) {
  if (dbh === db) {
    dbh = null;
    dbp = null;
  }
}

// Odpre bazo. Če se v 10 s ne odzove (iOS jo včasih »zatakne«), vrne napako; pozno odprto povezavo zapre.
export function openDb() {
  if (dbp) return dbp;
  const p = new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (dbp === p) dbp = null;
      reject(err);
    };
    const timer = setTimeout(() => fail(new Error('Shramba se ne odziva. Zapri aplikacijo in jo znova odpri.')), OPEN_TIMEOUT);
    let req;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      fail(err);
      return;
    }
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
    req.onsuccess = () => {
      const db = req.result;
      if (settled) {
        db.close(); // prepozno – klicatelj je že dobil napako
        return;
      }
      settled = true;
      clearTimeout(timer);
      db.onversionchange = () => {
        db.close();
        forget(db);
      };
      db.onclose = () => forget(db);
      dbh = db;
      resolve(db);
    };
    req.onerror = () => fail(req.error || new Error('Shrambe ni mogoče odpreti.'));
  });
  dbp = p;
  return p;
}

// Zapre povezavo (npr. ko se stran skrije); naslednja operacija jo odpre znova.
export function closeDb() {
  const db = dbh;
  dbh = null;
  dbp = null;
  try {
    db?.close();
  } catch {
    /* že zaprta */
  }
}

// Nova transakcija; če je povezava medtem zaprta (InvalidStateError), jo enkrat odpre znova.
async function txn(stores, mode = 'readonly') {
  for (let attempt = 0; ; attempt++) {
    const db = await openDb();
    try {
      return db.transaction(stores, mode);
    } catch (err) {
      if (attempt === 0 && err?.name === 'InvalidStateError') {
        forget(db);
        continue;
      }
      throw err;
    }
  }
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transakcija prekinjena'));
  });
}

export async function getAll(store) {
  const tx = await txn(store);
  return new Promise((resolve, reject) => {
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    tx.onabort = () => reject(tx.error || new Error('Transakcija prekinjena'));
  });
}

export async function putMany(store, values) {
  const tx = await txn(store, 'readwrite');
  const s = tx.objectStore(store);
  for (const v of values) s.put(v);
  return done(tx);
}

export async function deleteMany(store, keys) {
  const tx = await txn(store, 'readwrite');
  const s = tx.objectStore(store);
  for (const k of keys) s.delete(k);
  return done(tx);
}

// Več sprememb v eni transakciji: ops = [{ store, put: [...], del: [...] }]
export async function commit(ops) {
  const names = [...new Set(ops.map((o) => o.store))];
  const tx = await txn(names, 'readwrite');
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
