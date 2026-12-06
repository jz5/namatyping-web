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

const { publish, get, remove, userKey, broadcastKey, pageMeta, broadcastRanking } = await import("../worker/results");

class MemoryKV {
  data = new Map<string, string>();
  async get(key: string | string[], type?: string): Promise<unknown> {
    if (Array.isArray(key)) {
      const out = new Map<string, unknown>();
      for (const k of key) {
        const v = this.data.get(k);
        out.set(k, v === undefined ? null : type === "json" ? JSON.parse(v) : v);
      }
      return out;
    }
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

  describe("同じ放送の曲", () => {
    type Song = { id: string; title: string; playedAt: string };
    const publishSong = async (title: string, playedAt: string, program?: string, user = "u1") => {
      const res = await publish(post({ ...sample, title, playedAt, program }, { "X-Test-User": user }), env);
      return ((await res.json()) as { id: string }).id;
    };
    const songsOf = async (id: string) => ((await (await get(id, env)).json()) as { broadcast: Song[] }).broadcast;

    it("同じ配信者が同じ番組で公開した結果を、プレイした順にまとめる。番組 ID は保存しない", async () => {
      const b = await publishSong("2 曲目", "2026-12-06T12:10:00.000Z", "lv345678901");
      const a = await publishSong("1 曲目", "2026-12-06T12:00:00.000Z", "lv345678901");
      const other = await publishSong("別の放送", "2026-12-06T12:05:00.000Z", "lv999");
      const expected = [
        { id: a, title: "1 曲目", playedAt: "2026-12-06T12:00:00.000Z" },
        { id: b, title: "2 曲目", playedAt: "2026-12-06T12:10:00.000Z" },
      ];
      expect(await songsOf(a)).toEqual(expected);
      expect(await songsOf(b)).toEqual(expected);
      expect((await songsOf(other)).map((s) => s.id)).toEqual([other]);
      const saved = [...kv.data.entries()].map(([k, v]) => `${k} ${v}`).join("\n");
      expect(saved).not.toContain("lv345678901");
    });

    it("同じ番組でも、配信者が違えば別の放送", async () => {
      const a = await publishSong("A", "2026-12-06T12:00:00.000Z", "lv1", "u1");
      const b = await publishSong("B", "2026-12-06T12:01:00.000Z", "lv1", "u2");
      expect((await songsOf(a)).map((s) => s.id)).toEqual([a]);
      expect((await songsOf(b)).map((s) => s.id)).toEqual([b]);
    });

    it("番組に接続せずに公開した結果や、番組 ID の形が違うものはまとめない", async () => {
      const a = await publishSong("A", "2026-12-06T12:00:00.000Z");
      const b = await publishSong("B", "2026-12-06T12:01:00.000Z");
      const c = await publishSong("C", "2026-12-06T12:02:00.000Z", "lv1/../x");
      for (const id of [a, b, c]) expect((await songsOf(id)).map((s) => s.id)).toEqual([id]);
      expect([...kv.data.keys()].some((k) => k.startsWith("broadcast:"))).toBe(false);
    });

    it("公開をやめた曲は一覧から外す。最後の 1 曲をやめれば一覧も消す", async () => {
      const a = await publishSong("A", "2026-12-06T12:00:00.000Z", "lv1");
      const b = await publishSong("B", "2026-12-06T12:01:00.000Z", "lv1");
      const del = (id: string) =>
        remove(new Request(`${ORIGIN}/play/api/results/${id}`, { method: "DELETE", headers: { Origin: ORIGIN, "X-Test-User": "u1" } }), id, env);
      await del(a);
      expect((await songsOf(b)).map((s) => s.id)).toEqual([b]);
      await del(b);
      expect([...kv.data.keys()].some((k) => k.startsWith("broadcast:"))).toBe(false);
    });

    it("放送の一覧を書き換えられなくても、公開と取り消しは成功にする（二重に公開させない）", async () => {
      const put = kv.put.bind(kv);
      kv.put = async (key: string, value: string) => {
        if (key.startsWith("broadcast:")) throw new Error("KV error");
        return put(key, value);
      };
      const res = await publish(post({ ...sample, program: "lv1" }), env);
      expect(res.status).toBe(201);
      const { id } = (await res.json()) as { id: string };
      expect((await songsOf(id)).map((s) => s.id)).toEqual([id]);
      const del = remove(new Request(`${ORIGIN}/play/api/results/${id}`, { method: "DELETE", headers: { Origin: ORIGIN, "X-Test-User": "u1" } }), id, env);
      expect((await del).status).toBe(204);
    });

    describe("合計ランキング用の名前と点数（/play/api/results/<ID>/broadcast）", () => {
      const entry = (name: string, score: number, id = "secret-user-id") => ({ ...sample.ranking[0], name, score, id });
      const publishWith = async (title: string, playedAt: string, ranking: unknown[], program = "lv1") => {
        const res = await publish(post({ ...sample, title, playedAt, program, ranking }), env);
        return ((await res.json()) as { id: string }).id;
      };
      const req = (id: string, method = "GET") => new Request(`${ORIGIN}/play/api/results/${id}/broadcast?x=1`, { method });

      it("同じ放送の曲ごとに、曲名と名前・点数だけを返す。ユーザー ID・判定の履歴・番組 ID は返さない", async () => {
        const a = await publishWith("1 曲目", "2026-12-06T12:00:00.000Z", [entry("たろう", 900), entry("はなこ", 800)]);
        const b = await publishWith("2 曲目", "2026-12-06T12:10:00.000Z", [entry("はなこ", 1000)]);
        const res = await broadcastRanking(req(b), b, env);
        expect(res.status).toBe(200);
        expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
        const text = await res.text();
        expect(JSON.parse(text)).toEqual({
          songs: [
            { id: a, title: "1 曲目", playedAt: "2026-12-06T12:00:00.000Z", ranking: [{ name: "たろう", score: 900 }, { name: "はなこ", score: 800 }] },
            { id: b, title: "2 曲目", playedAt: "2026-12-06T12:10:00.000Z", ranking: [{ name: "はなこ", score: 1000 }] },
          ],
          missing: 0,
        });
        for (const secret of ["secret-user-id", "owner", "broadcast", "results", "Great", "totalScore", "previousRank", "あのひ"]) expect(text).not.toContain(secret);
      });

      it("仮 ID は合計ランキングにだけ返し、結果のページには返さない。形の違う仮 ID は保存しない", async () => {
        const pid = "0123456789abcdef";
        const a = await publishWith("曲", "2026-12-06T12:00:00.000Z", [
          { ...entry("たろう", 900), pid },
          { ...entry("はなこ", 800), pid: "not-a-pid" },
          { ...entry("じろう", 700), pid: "0123456789ABCDEF" },
        ]);
        const data = (await (await broadcastRanking(req(a), a, env)).json()) as { songs: { ranking: unknown[] }[] };
        expect(data.songs[0].ranking).toEqual([{ name: "たろう", score: 900, pid }, { name: "はなこ", score: 800 }, { name: "じろう", score: 700 }]);
        const page = await (await get(a, env)).text();
        expect(page).not.toContain(pid);
        expect(page).not.toContain("pid");
        expect([...kv.data.values()].join()).not.toContain("not-a-pid");
      });

      it("「名無し」と空の名前は返さない", async () => {
        const a = await publishWith("曲", "2026-12-06T12:00:00.000Z", [entry("名無し", 1000), entry("", 900), entry("たろう", 500)]);
        const data = (await (await broadcastRanking(req(a), a, env)).json()) as { songs: { ranking: unknown[] }[] };
        expect(data.songs[0].ranking).toEqual([{ name: "たろう", score: 500 }]);
      });

      it("知らない ID は 404", async () => {
        const res = await broadcastRanking(req("Unknown000"), "Unknown000", env);
        expect(res.status).toBe(404);
        expect(res.headers.get("Cache-Control")).toBe("no-store");
      });

      it("放送にまとめていない結果は、その曲だけを返す", async () => {
        const a = await publish(post(sample), env).then(async (r) => ((await r.json()) as { id: string }).id);
        const data = (await (await broadcastRanking(req(a), a, env)).json()) as { songs: { id: string }[]; missing: number };
        expect(data.songs.map((s) => s.id)).toEqual([a]);
        expect(data.missing).toBe(0);
      });

      it("一覧に残っているのに読めない曲は missing に数える", async () => {
        const a = await publishWith("A", "2026-12-06T12:00:00.000Z", [entry("たろう", 1)]);
        const b = await publishWith("B", "2026-12-06T12:01:00.000Z", [entry("たろう", 2)]);
        kv.data.delete(`results:${a}`); // 一覧から外せないまま消えた結果
        const data = (await (await broadcastRanking(req(b), b, env)).json()) as { songs: { id: string }[]; missing: number };
        expect(data.songs.map((s) => s.id)).toEqual([b]);
        expect(data.missing).toBe(1);
      });

      it("応答を Cache API にクエリを外した URL でキャッシュし、見る人どうしで使い回す。読み取りに失敗したときはキャッシュしない", async () => {
        const a = await publishWith("A", "2026-12-06T12:00:00.000Z", [entry("たろう", 1)]);
        const b = await publishWith("B", "2026-12-06T12:01:00.000Z", [entry("たろう", 2)]);
        const stored = new Map<string, Response>();
        const cache = {
          match: async (r: Request) => stored.get(r.url)?.clone(),
          put: async (r: Request, res: Response) => void stored.set(r.url, res),
        } as unknown as Cache;
        const waits: Promise<unknown>[] = [];
        const ctx = { waitUntil: (p: Promise<unknown>) => void waits.push(p) };

        // 読み取りに失敗した曲があれば、キャッシュしない
        const get0 = kv.get.bind(kv);
        kv.get = async (key: string | string[], type?: string) => {
          if (Array.isArray(key) ? key.includes(`results:${a}`) : key === `results:${a}`) throw new Error("KV error");
          return get0(key, type);
        };
        const partial = (await (await broadcastRanking(req(b), b, env, ctx, cache)).json()) as { missing: number };
        expect(partial.missing).toBe(1);
        await Promise.all(waits);
        expect(stored.size).toBe(0);
        kv.get = get0;

        await broadcastRanking(req(b), b, env, ctx, cache);
        await Promise.all(waits);
        expect([...stored.keys()]).toEqual([`${ORIGIN}/play/api/results/${b}/broadcast`]);
        // キャッシュがあれば KV は読まない
        kv.get = async () => {
          throw new Error("KV を読んだ");
        };
        const cached = (await (await broadcastRanking(req(b), b, env, ctx, cache)).json()) as { songs: unknown[]; missing: number };
        expect(cached.songs).toHaveLength(2);
        expect(cached.missing).toBe(0);
        // HEAD は本文なし
        const head = await broadcastRanking(req(b, "HEAD"), b, env, ctx, cache);
        expect(head.status).toBe(200);
        expect(await head.text()).toBe("");
      });

      it("55 曲あっても KV の一括取得を使い、get 呼び出しは 3 回（50 回未満）に収まる", async () => {
        const ids: string[] = [];
        const bkey = await broadcastKey(env, "u1", "lv-many");
        const expiresAt = new Date(Date.now() + 30 * 86400_000).toISOString();
        const items: { id: string; title: string; playedAt: string; expiresAt: string }[] = [];
        for (let i = 0; i < 55; i++) {
          const id = `Song${String(i).padStart(6, "0")}`;
          const playedAt = new Date(Date.UTC(2026, 11, 6, 12, i)).toISOString();
          ids.push(id);
          items.push({ id, title: `曲 ${i + 1}`, playedAt, expiresAt });
          kv.data.set(
            `results:${id}`,
            JSON.stringify({
              owner: "owner-hash",
              createdAt: playedAt,
              expiresAt,
              broadcast: bkey,
              data: { title: `曲 ${i + 1}`, playedAt, ranking: [entry("たろう", 100 + i)] },
            }),
          );
        }
        kv.data.set(`broadcast:${bkey}`, JSON.stringify({ items }));

        let getCalls = 0;
        const get0 = kv.get.bind(kv);
        kv.get = async (key: string | string[], type?: string) => {
          getCalls++;
          return get0(key, type);
        };
        const res = await broadcastRanking(req(ids[0]), ids[0], env);
        expect(res.status).toBe(200);
        const data = (await res.json()) as { songs: { id: string }[]; missing: number };
        expect(data.songs).toHaveLength(55);
        expect(data.missing).toBe(0);
        expect(getCalls).toBe(3);
      });
    });

    it("放送のキーは、配信者のユーザー ID と番組 ID から作る鍵付きのハッシュ（ユーザー ID のハッシュとは別の鍵）", async () => {
      const key = await broadcastKey(env, "u1", "lv1");
      expect(key).toMatch(/^[0-9a-f]{32}$/);
      expect(await broadcastKey(env, "u1", "lv2")).not.toBe(key);
      expect(await broadcastKey(env, "u2", "lv1")).not.toBe(key);
      expect((await userKey(env, "u1:lv1")).slice(0, 32)).not.toBe(key);
    });
  });

  it("ハッシュにする前に公開した結果（ユーザー ID のまま）も、本人なら取り消せる", async () => {
    kv.data.set("results:OldResult0", JSON.stringify({ owner: "u1", createdAt: "", expiresAt: "", data: sample }));
    const del = (user: string) =>
      remove(new Request(`${ORIGIN}/play/api/results/OldResult0`, { method: "DELETE", headers: { Origin: ORIGIN, "X-Test-User": user } }), "OldResult0", env);
    expect((await del("u2")).status).toBe(403);
    expect((await del("u1")).status).toBe(204);
    expect(kv.data.has("results:OldResult0")).toBe(false);
  });

  describe("結果のページのタイトルとカード", () => {
    const url = `${ORIGIN}/play/r/AbCdEfGhIj?utm=x`;
    const entry = (name: string, score: number, rank: number | null) => ({ rank, name, score, previousRank: null, totalScore: score, results: [] });
    const results = (title: string, ...ranking: ReturnType<typeof entry>[]) => ({ title, playedAt: "2026-12-06T00:00:00Z", ranking });

    it("曲名と 1 位の名前・点数を出し、URL のクエリは外す", () => {
      expect(pageMeta(results("テスト曲", entry("A", 98, 1), entry("B", 50, 2)), url)).toEqual({
        title: "「テスト曲」の採点結果 - ニコ生タイピング",
        ogTitle: "「テスト曲」1 位：A（98 点）",
        description: "参加 2 人。ニコ生タイピングの採点結果。ランキングと、参加者ごとの判定の履歴を見られます。",
        url: `${ORIGIN}/play/r/AbCdEfGhIj`,
      });
    });

    it("同率 1 位は 3 人までなら全員の名前を、4 人以上なら人数だけを出す", () => {
      const three = results("曲", entry("A", 98, 1), entry("B", 98, 1), entry("C", 98, 1), entry("D", 10, 4));
      expect(pageMeta(three, url).ogTitle).toBe("「曲」1 位：A、B、C（98 点）");
      const four = results("曲", entry("A", 98, 1), entry("B", 98, 1), entry("C", 98, 1), entry("D", 98, 1));
      expect(pageMeta(four, url).ogTitle).toBe("「曲」1 位：98 点（4 人）");
    });

    it("1 位が 0 点なら 1 位は出さない", () => {
      expect(pageMeta(results("曲", entry("A", 0, 1), entry("B", 0, 1)), url).ogTitle).toBe("「曲」の採点結果");
      expect(pageMeta(results("曲"), url).description).toMatch(/^参加 0 人。/);
    });

    it("結果がないときは決まった文を出す", () => {
      expect(pageMeta(null, url)).toMatchObject({ title: "採点結果 - ニコ生タイピング", ogTitle: "採点結果 - ニコ生タイピング" });
      expect(pageMeta(results("  "), url).title).toBe("採点結果 - ニコ生タイピング");
    });

    it("長い曲名や名前は縮める", () => {
      expect(pageMeta(results("あ".repeat(100)), url).title).toBe(`「${"あ".repeat(59)}…」の採点結果 - ニコ生タイピング`);
      expect(pageMeta(results("あ".repeat(100), entry("い".repeat(30), 5, 1)), url).ogTitle).toBe(
        `「${"あ".repeat(39)}…」1 位：${"い".repeat(19)}…（5 点）`,
      );
    });
  });

  it("1 日に公開できる回数に上限がある", async () => {
    for (let i = 0; i < 50; i++) expect((await publish(post(sample), env)).status).toBe(201);
    expect((await publish(post(sample), env)).status).toBe(429);
  });

  it("長い絵文字を切り詰めても壊れたサロゲートにならず、タイムゾーンの違う日時も正しく並ぶ", async () => {
    const longEmoji = "😀".repeat(120);
    const res1 = await publish(
      post({
        ...sample,
        title: longEmoji,
        playedAt: "2026-12-06T21:05:00+09:00", // UTC 12:05
        program: "lv777",
        ranking: [{ ...sample.ranking[0], name: longEmoji }],
      }),
      env,
    );
    expect(res1.status).toBe(201);
    const { id: id1 } = (await res1.json()) as { id: string };
    const res2 = await publish(
      post({
        ...sample,
        title: "先",
        playedAt: "2026-12-06T12:00:00Z", // UTC 12:00
        program: "lv777",
      }),
      env,
    );
    const { id: id2 } = (await res2.json()) as { id: string };

    const data = (await (await get(id1, env)).json()) as { title: string; ranking: { name: string }[]; broadcast: { id: string }[] };
    // サロゲートペアの片割れが残っていないこと
    expect([...data.ranking[0].name]).toHaveLength(100);
    expect(data.ranking[0].name).toBe("😀".repeat(100));
    expect(data.broadcast.map((s) => s.id)).toEqual([id2, id1]);
  });
});
