// 封面持久化：用 IndexedDB 而非 localStorage。
//
// 背景（封面重启后丢失的根因）：localStorage 单个 origin 只有约 5MB 配额，
// 而每首封面是 160px PNG 的 base64（约 8~12KB），几百首就轻松超限。
// 一旦 setItem 抛 QuotaExceededError 被 catch 吞掉，封面就再也写不进去，
// 又因为曲库元数据里已剥离 cover，重启后封面彻底无处可寻。
//
// IndexedDB 容量以磁盘为限（远超 5MB），写入异步、不阻塞主线程，且支持
// 按 key 增量 put——因此绝不会因为某一批数据缺封面而误删其它已存封面。

const DB_NAME = 'beatfx-covers';
const STORE = 'covers';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbPromise = null; reject(req.error); };
      req.onblocked = () => { dbPromise = null; reject(new Error('indexedDB blocked')); };
    } catch (err) {
      dbPromise = null;
      reject(err);
    }
  });
  return dbPromise;
}

// 一次性读出全部封面 { path: dataUrl }。冷启动时调用一次即可。
export async function loadAllCovers(): Promise<Record<string, string>> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const out: Record<string, string> = {};
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (cur) {
        if (typeof cur.value === 'string') out[String(cur.key)] = cur.value;
        cur.continue();
      } else {
        resolve(out);
      }
    };
    req.onerror = () => reject(req.error);
  });
}

// 增量写入：只 put 有值的封面，不删除其它条目。
// 这样即使某次传入的列表缺封面（例如尚未补全），也不会抹掉已存好的封面。
export async function saveCovers(map: Record<string, string>): Promise<void> {
  const entries = Object.entries(map).filter(([, v]) => typeof v === 'string' && v.length > 0);
  if (!entries.length) return;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    for (const [key, value] of entries) store.put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// 删除指定路径的封面（曲目被移出列表时调用，避免残留垃圾）。
export async function removeCovers(paths: string[]): Promise<void> {
  if (!paths.length) return;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    for (const p of paths) store.delete(p);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// 清空全部封面（清空播放列表时调用）。
export async function clearCovers(): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
