/**
 * 参加者ごとの戦績集計と検索、記録のファイルの読み込み（src/records.ts）
 */
import { describe, expect, it } from "vitest";
import {
  applyPlay,
  importRecordsFile,
  importRecordsMessage,
  matchesPlayerQuery,
  memoryRecords,
  normalizeSongRecord,
  parseRecordsFile,
  RECORDS_FILE_MAX_BYTES,
  summarizePlayers,
  type SongRecord,
} from "../src/records";

describe("参加者ごとの戦績", () => {
  it("曲ごとの記録から、参加者ごとの曲数・延べ回数・平均自己ベスト・最高点保有数をまとめる", () => {
    let s1: SongRecord | null = null;
    s1 = applyPlay(s1, { key: "k1", title: "曲 1" }, [{ userId: "u1", name: "たろう", score: 800 }, { userId: "u2", name: "はなこ", score: 900 }], "2026-12-01T10:00:00Z").record;
    s1 = applyPlay(s1, { key: "k1", title: "曲 1" }, [{ userId: "u1", name: "たろう改", score: 950 }], "2026-12-02T10:00:00Z").record;

    let s2: SongRecord | null = null;
    s2 = applyPlay(s2, { key: "k2", title: "曲 2" }, [{ userId: "u1", name: "たろう改", score: 750 }], "2026-12-03T10:00:00Z").record;

    const list = summarizePlayers([s1, s2]);
    expect(list.map((p) => [p.userId, p.name, p.songs, p.totalPlays, p.avgBest, p.crowns])).toEqual([
      ["u1", "たろう改", 2, 3, 850, 2],
      ["u2", "はなこ", 1, 1, 900, 0],
    ]);
    expect(list[0].entries.map((e) => [e.title, e.best, e.isSongBest])).toEqual([
      ["曲 1", 950, true],
      ["曲 2", 750, true],
    ]);
  });

  it("名前（かな・カナ・全角半角を区別しない）とユーザー ID で検索できる", () => {
    const p = { userId: "123456", name: "タロウ_Ａ" };
    expect(matchesPlayerQuery(p, "")).toBe(true);
    expect(matchesPlayerQuery(p, "たろう")).toBe(true);
    expect(matchesPlayerQuery(p, "a")).toBe(true);
    expect(matchesPlayerQuery(p, "345")).toBe(true);
    expect(matchesPlayerQuery(p, "はなこ")).toBe(false);
  });
});

describe("記録のファイルの読み込み（形のおかしいもの）", () => {
  const good = applyPlay(null, { key: "k1", title: "曲 1" }, [{ userId: "u1", name: "たろう", score: 800 }], "2026-12-01T10:00:00.000Z").record;
  const file = (songs: unknown[]) => JSON.stringify({ app: "namatyping-web", kind: "records", version: 1, exportedAt: "x", songs });

  it("記録のファイルでなければ例外", () => {
    expect(() => parseRecordsFile("{")).toThrow("JSON のファイルではありません");
    expect(() => parseRecordsFile(JSON.stringify({ app: "namatyping-web", kind: "plays", songs: [] }))).toThrow();
    expect(() => parseRecordsFile("null")).toThrow();
  });

  it("正しい記録はそのまま読み込む", () => {
    expect(parseRecordsFile(file([good]))).toEqual({ songs: [good], skipped: 0 });
  });

  it("key・players のない曲や、日時がどこからも分からない曲は捨てて数える", () => {
    const { songs, skipped } = parseRecordsFile(
      file([
        null,
        "abc",
        { ...good, key: undefined },
        { ...good, key: "" },
        { ...good, key: "k2", players: null },
        { ...good, key: "k3", players: [] },
        { ...good, key: "k4", lastPlayedAt: "not a date", players: {} },
        good,
      ]),
    );
    expect(songs.map((s) => s.key)).toEqual(["k1"]);
    expect(skipped).toBe(7);
  });

  it("best・title・lastPlayedAt・plays がおかしい曲は直す", () => {
    const { songs, skipped } = parseRecordsFile(
      file([
        { key: "a", players: good.players },
        { ...good, key: "b", title: 123, best: { userId: "u1", score: "high" }, lastPlayedAt: 0, plays: -1 },
      ]),
    );
    expect(skipped).toBe(0);
    for (const s of songs) {
      expect(s.title).toBe("");
      expect(s.lastPlayedAt).toBe("2026-12-01T10:00:00.000Z");
      expect(s.best).toEqual({ userId: "u1", name: "たろう", score: 800, at: "2026-12-01T10:00:00.000Z" });
      expect(s.plays).toBe(1);
    }
  });

  it("参加者の項目を確かめ、直せない参加者は捨て、直せるものは直す", () => {
    const p = good.players.u1;
    const [s] = parseRecordsFile(
      file([
        {
          ...good,
          players: {
            ok: p,
            noBest: { ...p, best: undefined },
            nanLast: { ...p, last: "1" },
            noDate: { ...p, lastAt: "?", history: [] },
            notObject: 5,
            fixed: { ...p, name: 42, bestAt: null, plays: "x", history: [null, { score: 700, at: "bad" }, { score: 600, at: "2026-11-30T00:00:00Z" }, "x"] },
            fromHistory: { ...p, lastAt: undefined, history: [{ score: 500, at: "2026-11-29T00:00:00Z" }] },
          },
        },
      ]),
    ).songs;
    expect(Object.keys(s.players).sort()).toEqual(["fixed", "fromHistory", "ok"]);
    expect(s.players.fixed).toEqual({
      name: "fixed",
      best: 800,
      bestAt: "2026-12-01T10:00:00.000Z",
      last: 800,
      lastAt: "2026-12-01T10:00:00.000Z",
      plays: 1,
      history: [{ score: 600, at: "2026-11-30T00:00:00.000Z" }],
    });
    expect(s.players.fromHistory.lastAt).toBe("2026-11-29T00:00:00.000Z");
  });

  it("読み込んだ記録は、参加者ごとの戦績にまとめても例外にならない", () => {
    const { songs } = parseRecordsFile(file([{ key: "a", players: { u1: { best: 1, last: 1, lastAt: "2026-12-01" } } }, { ...good, best: null }]));
    expect(() => summarizePlayers(songs)).not.toThrow();
    expect(summarizePlayers(songs)[0]).toMatchObject({ userId: "u1", songs: 2 });
  });

  it("大きすぎるファイルは読まずに断る。読み込んだら今の記録と合わせ、捨てた数を知らせる", async () => {
    const store = memoryRecords();
    let read = false;
    const big = { size: RECORDS_FILE_MAX_BYTES + 1, text: async () => ((read = true), file([good])) };
    await expect(importRecordsFile(big, store)).rejects.toThrow("20 MB");
    expect(read).toBe(false);

    const result = await importRecordsFile({ size: 100, text: async () => file([good, { key: 1 }]) }, store);
    expect(result).toEqual({ imported: 1, skipped: 1 });
    expect(await store.get("k1")).toEqual(good);
    expect(importRecordsMessage(result)).toBe("1 曲の記録を読み込みました。形のおかしい 1 曲は読み込みませんでした");
    expect(importRecordsMessage({ imported: 2, skipped: 0 })).toBe("2 曲の記録を読み込みました");
  });

  it("保存してあった形のおかしい記録は、読み出すときに直すか捨てる", () => {
    expect(normalizeSongRecord(undefined)).toBeNull();
    expect(normalizeSongRecord({ ...good, best: undefined })?.best?.score).toBe(800);
  });
});
