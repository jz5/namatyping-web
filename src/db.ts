/**
 * ブラウザの中の保存場所（IndexedDB。Web 版で追加）
 *   - sounds：差し替えた効果音（src/sounds.ts）
 *   - records：曲ごとの点数の記録（src/records.ts）
 *   - plays：1 曲ごとの採点結果の控え（src/plays.ts）
 *   - setlist：セットリストのファイルハンドル（src/setlistStore.ts）
 */
export const DB_NAME = "namatyping";
const VERSION = 4;
export const STORES = ["sounds", "records", "plays", "setlist"] as const;
export type StoreName = (typeof STORES)[number];

export function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      for (const name of STORES) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** 1 回の読み書き */
export async function run<T>(store: StoreName, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const req = f(db.transaction(store, mode).objectStore(store));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  }).finally(() => db.close());
}
