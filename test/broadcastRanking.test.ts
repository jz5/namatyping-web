/**
 * 同じ放送で公開した曲の合計ランキング集計（src/broadcastRanking.ts）
 */
import { describe, expect, it } from "vitest";
import { aggregateBroadcastRanking, type BroadcastSongResult } from "../src/broadcastRanking";

describe("同じ放送の合計ランキング", () => {
  it("複数曲の点数を名前ごとに合計し、同点は同じ順位にする", () => {
    const songs: BroadcastSongResult[] = [
      {
        id: "a",
        title: "1 曲目",
        playedAt: "2026-12-06T12:00:00Z",
        ranking: [
          { name: "たろう", score: 900 },
          { name: "はなこ", score: 800 },
          { name: "じろう", score: 500 },
        ],
      },
      {
        id: "b",
        title: "2 曲目",
        playedAt: "2026-12-06T12:10:00Z",
        ranking: [
          { name: "はなこ", score: 900 },
          { name: "たろう", score: 800 },
          { name: "さぶろう", score: 1000 },
        ],
      },
    ];
    expect(aggregateBroadcastRanking(songs)).toEqual([
      { rank: 1, name: "たろう", total: 1700, songs: 2, scores: [900, 800] },
      { rank: 1, name: "はなこ", total: 1700, songs: 2, scores: [800, 900] },
      { rank: 3, name: "さぶろう", total: 1000, songs: 1, scores: [null, 1000] },
      { rank: 4, name: "じろう", total: 500, songs: 1, scores: [500, null] },
    ]);
  });

  it("同じ曲の中に同名が複数いても 1 曲につき最高点の 1 回ぶんだけ数える", () => {
    const songs: BroadcastSongResult[] = [
      {
        id: "a",
        title: "曲",
        playedAt: "2026-12-06T12:00:00Z",
        ranking: [
          { name: "名無し", score: 300 },
          { name: "名無し", score: 700 },
        ],
      },
    ];
    expect(aggregateBroadcastRanking(songs)).toEqual([{ rank: 1, name: "名無し", total: 700, songs: 1, scores: [700] }]);
  });
});
