/**
 * 中継（worker/index.ts）がほかのサイトのページからの呼び出しを断るか
 */
import { describe, expect, it } from "vitest";
import worker, { fromOtherSite } from "../worker/index";
import type { ResultsEnv } from "../worker/results";

const url = new URL("https://namatyping.pronama.jp/play/api/mpn");
const req = (headers: Record<string, string>) => new Request(url, { headers });

describe("中継の呼び出し元", () => {
  it("同じサイトのページと、ヘッダーのない呼び出しは通す", () => {
    expect(fromOtherSite(req({ "Sec-Fetch-Site": "same-origin" }), url)).toBe(false);
    expect(fromOtherSite(req({ "Sec-Fetch-Site": "same-origin", Origin: "https://namatyping.pronama.jp" }), url)).toBe(false);
    expect(fromOtherSite(req({ "Sec-Fetch-Site": "none" }), url)).toBe(false);
    expect(fromOtherSite(req({}), url)).toBe(false);
  });

  it("ほかのサイトのページからは断る", () => {
    expect(fromOtherSite(req({ "Sec-Fetch-Site": "cross-site" }), url)).toBe(true);
    expect(fromOtherSite(req({ "Sec-Fetch-Site": "same-site" }), url)).toBe(true);
    expect(fromOtherSite(req({ Origin: "https://example.com" }), url)).toBe(true);
  });
});

describe("Worker のルーティングと Origin 検証", () => {
  const env = {
    NICO_CLIENT_ID: "x",
    NICO_CLIENT_SECRET: "secret",
    RESULTS: {} as KVNamespace,
    ASSETS: { fetch: async () => new Response("<html></html>", { status: 200, headers: { "Content-Type": "text/html" } }) } as unknown as Fetcher,
  } as ResultsEnv;
  const ctx = {} as ExecutionContext;

  it("POST /play/logout は同一オリジンだけを受け付ける", async () => {
    const bad = await worker.fetch(new Request("https://namatyping.pronama.jp/play/logout", { method: "POST", headers: { Origin: "https://example.com" } }), env, ctx);
    expect(bad.status).toBe(403);
    const ok = await worker.fetch(
      new Request("https://namatyping.pronama.jp/play/logout", { method: "POST", headers: { Origin: "https://namatyping.pronama.jp" } }),
      env,
      ctx,
    );
    expect(ok.status).toBe(204);
  });

  it("結果ページ（/play/r/）は HEAD に対応し、DELETE は断る", async () => {
    const head = await worker.fetch(new Request("https://namatyping.pronama.jp/play/r/demo", { method: "HEAD" }), env, ctx);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    const del = await worker.fetch(new Request("https://namatyping.pronama.jp/play/r/Abcdefghij", { method: "DELETE" }), env, ctx);
    expect(del.status).toBe(405);
  });

  it("放送の合計ランキング（/play/api/results/<ID>/broadcast）は GET・HEAD だけ。形の違う ID と知らない ID は 404", async () => {
    const kvEnv = { ...env, RESULTS: { get: async () => null } as unknown as KVNamespace };
    const at = (id: string, method = "GET") => worker.fetch(new Request(`https://namatyping.pronama.jp/play/api/results/${id}/broadcast`, { method }), kvEnv, ctx);
    expect((await at("Abcdefghij", "POST")).status).toBe(405);
    expect((await at("Abcdefghij", "DELETE")).status).toBe(405);
    expect((await at("bad-id")).status).toBe(404);
    expect((await at("Abcdefghij")).status).toBe(404);
    expect((await at("Abcdefghij", "HEAD")).status).toBe(404);
  });
});
