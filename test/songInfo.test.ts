/**
 * 曲の見分け（ハッシュ）・難易度・曲ごとの記録
 */
import { describe, expect, it } from "vitest";
import { difficulty, songKey, stars } from "../src/core/songInfo";
import { applyPlay, mergeRecords, parseRecordsFile, exportRecords } from "../src/records";

const line = (time: number, words: string[], yomi = words) => ({ timePosition: time, words, yomi, text: words.join(""), textWithTimeTag: "" });

describe("同じ曲か", () => {
  it("歌詞が同じなら、タイムタグや読みが違っても同じキー", async () => {
    const a = await songKey({ lines: [line(0, ["夜", "空"], ["よる", "そら"]), line(5, ["星"], ["ほし"])] });
    const b = await songKey({ lines: [line(1.5, ["夜", "空"], ["よ", "ぞら"]), line(6, ["星"], ["ほし"])] });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
  });
  it("歌詞が違えば違うキー", async () => {
    const a = await songKey({ lines: [line(0, ["夜"])] });
    const b = await songKey({ lines: [line(0, ["朝"])] });
    expect(a).not.toBe(b);
  });
});

describe("難易度", () => {
  it("ゆっくりの曲はかんたん、速い曲はむずかしい", () => {
    // 10 秒ごとに 5 文字（0.5 文字/秒）
    const slow = difficulty({ lines: Array.from({ length: 10 }, (_, i) => line(i * 10, ["あいうえお"])) })!;
    expect(slow.level).toBe(1);
    expect(slow.label).toBe("かんたん");
    // 2 秒ごとに 12 文字（6 文字/秒）
    const fast = difficulty({ lines: Array.from({ length: 30 }, (_, i) => line(i * 2, ["あいうえおかきくけこさし"])) })!;
    expect(fast.level).toBe(5);
    expect(fast.peak).toBeGreaterThan(5);
  });
  it("歌詞がなければ null", () => {
    expect(difficulty({ lines: [] })).toBeNull();
  });
  it("★の並び", () => {
    expect(stars(3)).toBe("★★★☆☆");
  });
});

describe("曲ごとの記録", () => {
  const song = { key: "k", title: "曲" };
  it("初めての曲：全員の記録を作り、最高点を決める。更新の印は付けない", () => {
    const { record, outcomes } = applyPlay(null, song, [
      { userId: "a", name: "A", score: 800 },
      { userId: "b", name: "B", score: 600 },
    ], "2026-12-01T00:00:00Z");
    expect(record.plays).toBe(1);
    expect(record.best).toMatchObject({ userId: "a", score: 800 });
    expect(outcomes.get("a")).toMatchObject({ bestBefore: null, newBest: false, newSongBest: false, plays: 1 });
  });
  it("2 回目：自己ベストと最高点の更新を見分ける。前の記録は書き換えない", () => {
    const first = applyPlay(null, song, [
      { userId: "a", name: "A", score: 800 },
      { userId: "b", name: "B", score: 600 },
    ], "2026-12-01T00:00:00Z").record;
    const { record, outcomes } = applyPlay(first, song, [
      { userId: "a", name: "A", score: 700 },
      { userId: "b", name: "Bさん", score: 900 },
      { userId: "c", name: "C", score: 100 },
    ], "2026-12-02T00:00:00Z");
    expect(outcomes.get("a")).toMatchObject({ bestBefore: 800, lastBefore: 800, newBest: false, newSongBest: false });
    expect(outcomes.get("b")).toMatchObject({ bestBefore: 600, newBest: true, newSongBest: true, plays: 2 });
    expect(outcomes.get("c")).toMatchObject({ bestBefore: null, newBest: false, newSongBest: false });
    expect(record.best).toMatchObject({ userId: "b", name: "Bさん", score: 900 });
    expect(record.players.a).toMatchObject({ best: 800, last: 700, plays: 2 });
    expect(record.players.a.history.map((h) => h.score)).toEqual([700, 800]);
    expect(first.players.a.last).toBe(800);
  });
  it("書き出して読み込み、今の記録と合わせる", () => {
    const a = applyPlay(null, song, [{ userId: "a", name: "A", score: 500 }], "2026-12-01T00:00:00Z").record;
    const b = applyPlay(null, song, [{ userId: "a", name: "A2", score: 900 }, { userId: "z", name: "Z", score: 300 }], "2026-12-03T00:00:00Z").record;
    const [imported] = parseRecordsFile(JSON.stringify(exportRecords([b], "x")));
    const m = mergeRecords(a, imported);
    expect(m.players.a).toMatchObject({ name: "A2", best: 900, last: 900 });
    expect(m.players.a.history.map((h) => h.score)).toEqual([900, 500]);
    expect(m.players.z.best).toBe(300);
    expect(m.best?.score).toBe(900);
  });
  it("ほかのファイルは読み込まない", () => {
    expect(() => parseRecordsFile(JSON.stringify({ songs: [] }))).toThrow();
  });
});
