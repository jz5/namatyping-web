/**
 * 参加者ごとの戦績集計と検索（src/records.ts）
 */
import { describe, expect, it } from "vitest";
import { applyPlay, matchesPlayerQuery, summarizePlayers, type SongRecord } from "../src/records";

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
