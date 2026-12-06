/**
 * 同じ放送で公開した曲の合計ランキング集計（src/broadcastRanking.ts）
 */
import { describe, expect, it } from "vitest";
import { aggregateBroadcastRanking, broadcastSummary, type BroadcastSongResult } from "../src/broadcastRanking";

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
          { name: "たろう", score: 300 },
          { name: "たろう", score: 700 },
        ],
      },
    ];
    expect(aggregateBroadcastRanking(songs)).toEqual([{ rank: 1, name: "たろう", total: 700, songs: 1, scores: [700] }]);
  });

  it("「名無し」と空の名前は合計に入れない（別の人が 1 人にまとまって上位に入らないように）", () => {
    const songs: BroadcastSongResult[] = [
      {
        id: "a",
        title: "1 曲目",
        playedAt: "2026-12-06T12:00:00Z",
        ranking: [
          { name: "名無し", score: 1000 },
          { name: "たろう", score: 600 },
          { name: "", score: 900 },
        ],
      },
      {
        id: "b",
        title: "2 曲目",
        playedAt: "2026-12-06T12:10:00Z",
        ranking: [
          { name: " 名無し ", score: 1000 },
          { name: "  ", score: 900 },
        ],
      },
    ];
    expect(aggregateBroadcastRanking(songs)).toEqual([{ rank: 1, name: "たろう", total: 600, songs: 1, scores: [600, null] }]);
  });

  it("仮 ID があれば、同じ名前の別の人は別々に、名前を変えた人は 1 人として数える（名前は最後の曲のもの）", () => {
    const songs: BroadcastSongResult[] = [
      {
        id: "a",
        title: "1 曲目",
        playedAt: "2026-12-06T12:00:00Z",
        ranking: [
          { name: "たろう", score: 900, pid: "p1" },
          { name: "たろう", score: 800, pid: "p2" },
          { name: "はな", score: 500, pid: "p3" },
        ],
      },
      {
        id: "b",
        title: "2 曲目",
        playedAt: "2026-12-06T12:10:00Z",
        ranking: [
          { name: "たろう", score: 100, pid: "p1" },
          { name: "はなこ", score: 600, pid: "p3" },
        ],
      },
    ];
    expect(aggregateBroadcastRanking(songs)).toEqual([
      { rank: 1, name: "はなこ", total: 1100, songs: 2, scores: [500, 600] },
      { rank: 2, name: "たろう", total: 1000, songs: 2, scores: [900, 100] },
      { rank: 3, name: "たろう", total: 800, songs: 1, scores: [800, null] },
    ]);
  });

  it("仮 ID のない古い結果は名前で数え、その名前の仮 ID が 1 人ぶんだけならその人に寄せる", () => {
    const songs: BroadcastSongResult[] = [
      {
        id: "old",
        title: "古い曲",
        playedAt: "2026-12-06T12:00:00Z",
        ranking: [
          { name: "はなこ", score: 300 },
          { name: "たろう", score: 200 },
          { name: "じろう", score: 100 },
        ],
      },
      {
        id: "new",
        title: "新しい曲",
        playedAt: "2026-12-06T12:10:00Z",
        ranking: [
          { name: "はなこ", score: 500, pid: "p1" },
          { name: "たろう", score: 400, pid: "p2" },
          { name: "たろう", score: 350, pid: "p3" },
        ],
      },
    ];
    expect(aggregateBroadcastRanking(songs)).toEqual([
      { rank: 1, name: "はなこ", total: 800, songs: 2, scores: [300, 500] },
      { rank: 2, name: "たろう", total: 400, songs: 1, scores: [null, 400] },
      { rank: 3, name: "たろう", total: 350, songs: 1, scores: [null, 350] },
      { rank: 4, name: "たろう", total: 200, songs: 1, scores: [200, null] },
      { rank: 5, name: "じろう", total: 100, songs: 1, scores: [100, null] },
    ]);
  });

  it("何曲を集計したかと、読めなかった曲の数を出す", () => {
    expect(broadcastSummary(3, 0)).toBe("3 曲を集計");
    expect(broadcastSummary(3, 2)).toBe("5 曲中 3 曲を集計（2 曲は読み込めませんでした）");
  });
});
