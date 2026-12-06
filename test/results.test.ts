/**
 * 採点結果の公開（worker/results.ts）
 * ログインの確認（readSession）は差し替え、KV はメモリ上の簡単なものを使う。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../worker/auth", () => ({
  // テストでは X-Test-User ヘッダーをログイン中のユーザーとみなす
  readSession: async (request: Request) => {
    const user = request.headers.get("X-Test-User");
    return user ? { userId: user, accessToken: "", refreshToken: "", expiresAt: 0 } : null;
  },
}));

const { publish, get, remove, userKey, pageMeta } = await import("../worker/results");

class MemoryKV {
  data = new Map<string, string>();
  async get(key: string, type?: string) {
    const v = this.data.get(key);
    if (v === undefined) return null;
    return type === "json" ? JSON.parse(v) : v;
  }
  async put(key: string, value: string) {
    this.data.set(key, value);
  }
  async delete(key: string) {
    this.data.delete(key);
  }
}

const ORIGIN = "https://namatyping.pronama.jp";
let env: Parameters<typeof publish>[1];
let kv: MemoryKV;

beforeEach(() => {
  kv = new MemoryKV();
  env = { NICO_CLIENT_ID: "x", NICO_CLIENT_SECRET: "test-secret", RESULTS: kv as unknown as KVNamespace, ASSETS: {} as Fetcher };
});

const sample = {
  title: "テスト曲",
  playedAt: "2026-12-06T12:00:00.000Z",
  ranking: [
    {
      rank: 1,
      name: "たろう",
      score: 900,
      previousRank: null,
      totalScore: 900,
      results: [
        { no: 12, rating: "Great", line: 0, word: 0, count: null, time: 12.3, text: "あのひ" }, // text は送られても保存しない
        { rating: "Skip", line: 0, word: 1, count: 2, time: 12.3 },
        { no: 13, rating: "None", line: 1, word: 0, time: 15 },
      ],
      id: "secret-user-id", // 余計な項目は保存しない
    },
  ],
};

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}/play/api/results`, {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Test-User": "u1", ...headers },
    body: JSON.stringify(body),
  });
}

describe("採点結果の公開", () => {
  it("公開して、ID で読める。ユーザー ID や余計な項目は含めない", async () => {
    const res = await publish(post(sample), env);
    expect(res.status).toBe(201);
    const { id, url } = (await res.json()) as { id: string; url: string };
    expect(id).toMatch(/^[A-Za-z0-9]{10}$/);
    expect(url).toBe(`${ORIGIN}/play/r/${id}`);

    const data = (await (await get(id, env)).json()) as Record<string, unknown>;
    expect(data.title).toBe("テスト曲");
    expect(JSON.stringify(data)).not.toContain("secret-user-id");
    expect(JSON.stringify(data)).not.toContain("u1"); // 公開した人の ID も出さない
    expect(JSON.stringify(data)).not.toContain("あのひ"); // 打った言葉（歌詞）は保存しない
    const ranking = data.ranking as { results: unknown[] }[];
    expect(ranking[0].results).toEqual([
      { no: 12, rating: "Great", line: 0, word: 0, count: null, time: 12.3 },
      { no: null, rating: "Skip", line: 0, word: 1, count: 2, time: 12.3 },
      { no: 13, rating: "None", line: 1, word: 0, count: null, time: 15 },
    ]);
  });

  it("ログインしていなければ断る", async () => {
    const res = await publish(post(sample, { "X-Test-User": "" }), env);
    expect(res.status).toBe(401);
  });

  it("他のサイトからの送信は断る", async () => {
    const res = await publish(post(sample, { Origin: "https://example.com" }), env);
    expect(res.status).toBe(403);
  });

  it("形式の違うデータは断る", async () => {
    expect((await publish(post({ ...sample, ranking: [] }), env)).status).toBe(400);
    const bad = { ...sample, ranking: [{ ...sample.ranking[0], results: [{ no: 1, rating: "<b>", text: "" }] }] };
    expect((await publish(post(bad), env)).status).toBe(400);
    expect((await publish(post({ ...sample, playedAt: "x" }), env)).status).toBe(400);
    const badTime = { ...sample, ranking: [{ ...sample.ranking[0], results: [{ no: 1, rating: "Great", time: -1 }] }] };
    expect((await publish(post(badTime), env)).status).toBe(400);
  });

  it("公開をやめられるのは公開した本人だけ", async () => {
    const { id } = (await (await publish(post(sample), env)).json()) as { id: string };
    const del = (user: string) =>
      remove(new Request(`${ORIGIN}/play/api/results/${id}`, { method: "DELETE", headers: { Origin: ORIGIN, "X-Test-User": user } }), id, env);
    expect((await del("u2")).status).toBe(403);
    expect((await del("u1")).status).toBe(204);
    expect((await get(id, env)).status).toBe(404);
  });

  it("配信者のユーザー ID は、鍵付きのハッシュにして保存する", async () => {
    await publish(post(sample), env);
    const saved = [...kv.data.entries()].map(([k, v]) => `${k} ${v}`).join("\n");
    expect(saved).not.toContain("u1");
    const owner = await userKey(env, "u1");
    expect(owner).toMatch(/^[0-9a-f]{64}$/);
    expect(saved).toContain(owner);
    // 鍵が違えば別の値になる（鍵を知らなければ、ユーザー ID の番号を試しても同じ値を作れない）
    expect(await userKey({ ...env, NICO_CLIENT_SECRET: "other" }, "u1")).not.toBe(owner);
    expect(await userKey(env, "u2")).not.toBe(owner);
  });

  it("ハッシュにする前に公開した結果（ユーザー ID のまま）も、本人なら取り消せる", async () => {
    kv.data.set("results:OldResult0", JSON.stringify({ owner: "u1", createdAt: "", expiresAt: "", data: sample }));
    const del = (user: string) =>
      remove(new Request(`${ORIGIN}/play/api/results/OldResult0`, { method: "DELETE", headers: { Origin: ORIGIN, "X-Test-User": user } }), "OldResult0", env);
    expect((await del("u2")).status).toBe(403);
    expect((await del("u1")).status).toBe(204);
    expect(kv.data.has("results:OldResult0")).toBe(false);
  });

  it("結果のページのカード用のタイトルに曲名を入れる（長ければ縮め、URL のクエリは外す）", () => {
    expect(pageMeta("テスト曲", `${ORIGIN}/play/r/AbCdEfGhIj?utm=x`)).toEqual({
      title: "「テスト曲」の採点結果 - ニコ生タイピング",
      url: `${ORIGIN}/play/r/AbCdEfGhIj`,
    });
    expect(pageMeta(null, `${ORIGIN}/play/r/AbCdEfGhIj`).title).toBe("採点結果 - ニコ生タイピング");
    expect(pageMeta("  ", `${ORIGIN}/play/r/AbCdEfGhIj`).title).toBe("採点結果 - ニコ生タイピング");
    const long = pageMeta("あ".repeat(100), `${ORIGIN}/play/r/AbCdEfGhIj`).title;
    expect(long).toBe(`「${"あ".repeat(59)}…」の採点結果 - ニコ生タイピング`);
  });

  it("1 日に公開できる回数に上限がある", async () => {
    for (let i = 0; i < 50; i++) expect((await publish(post(sample), env)).status).toBe(201);
    expect((await publish(post(sample), env)).status).toBe(429);
  });
});
