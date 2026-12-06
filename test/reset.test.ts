// @vitest-environment jsdom
/**
 * このブラウザのデータをすべて消す（src/reset.ts）
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DB_NAME } from "../src/db";
import { resetBrowserData } from "../src/reset";

/** deleteDatabase を呼ぶと、次のタスクで onsuccess・onblocked のどれかを返す偽物 */
function fakeIndexedDb(event: "onsuccess" | "onblocked" | "onerror" = "onsuccess") {
  const deleted: string[] = [];
  const idb = {
    deleteDatabase(name: string) {
      deleted.push(name);
      const req: Record<string, (() => void) | null> = { onsuccess: null, onblocked: null, onerror: null };
      setTimeout(() => req[event]?.(), 0);
      return req;
    },
  } as unknown as IDBFactory;
  return { idb, deleted };
}

describe("このブラウザのデータをすべて消す", () => {
  beforeEach(() => localStorage.clear());

  it("ログアウトし、Web 版の localStorage と IndexedDB を消す", async () => {
    localStorage.setItem("namatyping.settings", "{}");
    localStorage.setItem("namatyping.demo-results", "{}");
    localStorage.setItem("namatyping-font-names", "{}");
    localStorage.setItem("other-app", "keep");
    const logout = vi.fn(async () => undefined);
    const { idb, deleted } = fakeIndexedDb();

    const result = await resetBrowserData({ storage: localStorage, indexedDB: idb, logout });

    expect(result).toEqual({ loggedOut: true });
    expect(logout).toHaveBeenCalledOnce();
    expect(Object.keys(localStorage)).toEqual(["other-app"]);
    expect(deleted).toEqual([DB_NAME]);
  });

  it("ログアウトに失敗しても、ブラウザ内のデータは消す", async () => {
    localStorage.setItem("namatyping.settings", "{}");
    const { idb, deleted } = fakeIndexedDb();
    const result = await resetBrowserData({ storage: localStorage, indexedDB: idb, logout: () => Promise.reject(new Error("offline")) });
    expect(result).toEqual({ loggedOut: false });
    expect(localStorage.length).toBe(0);
    expect(deleted).toEqual([DB_NAME]);
  });

  it("IndexedDB が開いたままで待たされても、止まらない", async () => {
    const { idb } = fakeIndexedDb("onblocked");
    await expect(resetBrowserData({ storage: localStorage, indexedDB: idb, logout: async () => undefined })).resolves.toEqual({ loggedOut: true });
  });
});
