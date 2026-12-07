/**
 * このブラウザのデータをすべて消す（Web 版で追加）
 *
 * ログアウトしたうえで、Web 版がブラウザ内に保存したもの（設定・曲ごとの記録・保存した採点結果・
 * 差し替えた効果音・デモの見本・フォント名のキャッシュ）を消す。共用のパソコンで使い終わったときなどに使う。
 * 公開した採点結果はサーバーにあるので、ここでは消えない（30 日で消える。先に取り消せる）。
 */
import { DB_NAME } from "./db";

/** Web 版が localStorage に使うキーは、すべてこれで始まる */
const STORAGE_PREFIX = "namatyping";

export interface ResetTargets {
  storage: Storage;
  indexedDB: IDBFactory | null;
  logout: () => Promise<void>;
}

/** 消す。ログアウトできたかを返す（できなくても、ブラウザ内のデータは消す） */
export async function resetBrowserData(t: ResetTargets): Promise<{ loggedOut: boolean }> {
  const loggedOut = await t.logout().then(
    () => true,
    () => false,
  );
  for (const key of Object.keys(t.storage)) {
    if (key.startsWith(STORAGE_PREFIX)) t.storage.removeItem(key);
  }
  if (t.indexedDB) await deleteDatabase(t.indexedDB);
  return { loggedOut };
}

function deleteDatabase(idb: IDBFactory): Promise<void> {
  return new Promise((resolve) => {
    const req = idb.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    // 開いたままの接続があると待たされる。消す予約はされ、ページを読み直すと消えるので、待たない
    req.onblocked = () => resolve();
  });
}
