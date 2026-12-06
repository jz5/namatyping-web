/**
 * 曲の見分け（ハッシュ）・難易度・曲ごとの記録
 */
import { describe, expect, it } from "vitest";
import { difficulty, songKey, starParts, stars } from "../src/core/songInfo";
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
  const kana = (n: number) => "あ".repeat(n);
  it("ゆっくりの曲はかんたん", () => {
    // 10 秒ごとに 5 文字。3 行先が出るまでの 30 秒で 5 文字なので、要る速さは 1 秒に 0.2 文字
    const slow = difficulty({ lines: Array.from({ length: 10 }, (_, i) => line(i * 10, [kana(5)])) })!;
    expect(slow).toMatchObject({ level: 1, label: "かんたん", kana: 50 });
    expect(slow.speed).toBeLessThan(1.2);
  });
  it("速い曲は ★5 の枠を超える", () => {
    // 2 秒ごとに 12 文字（1 秒に 6 文字）が続く。行は 6 秒は画面に残るので、少し遅れながらでも打てる
    const fast = difficulty({ lines: Array.from({ length: 30 }, (_, i) => line(i * 2, [kana(12)])) })!;
    expect(fast.speed).toBeGreaterThan(5);
    expect(fast.speed).toBeLessThanOrEqual(6);
    expect(fast.level).toBe(7);
    expect(fast.label).toBe("とてもむずかしい");
  });
  it("速いところのあとに間奏があれば、そのあいだに追いつけるので、ずっと速い曲よりやさしい", () => {
    const burst = Array.from({ length: 6 }, (_, i) => line(i * 2, [kana(12)]));
    // 間奏のあいだ、最後の 3 行は画面に残る（次の行が 30 秒後）
    const withBreak = difficulty({ lines: [...burst, line(40, [kana(5)]), line(70, [kana(5)]), line(100, [kana(5)])] })!;
    const continuous = difficulty({ lines: Array.from({ length: 9 }, (_, i) => line(i * 2, [kana(12)])) })!;
    expect(withBreak.speed).toBeLessThan(continuous.speed);
    expect(withBreak.level).toBeLessThan(continuous.level);
  });
  it("空の行も、出ると前の行を画面から押し出す", () => {
    const lines = [line(0, [kana(20)]), line(1, []), line(2, []), line(3, []), line(60, [kana(1)])];
    // 20 文字を 3 秒で打たなければならない
    expect(difficulty({ lines })!.speed).toBeCloseTo(6.7, 1);
  });
  it("同じ時刻に何行も出て、すぐ画面から消える行は数えない（曲の頭のクレジットの行など）", () => {
    const credits = [line(0, ["さくし"]), line(0, ["さっきょく"]), line(0, ["うた"]), line(0, ["へんきょく"])];
    const song = Array.from({ length: 20 }, (_, i) => line(10 + i * 5, [kana(5)]));
    const withCredits = difficulty({ lines: [...credits, ...song] })!;
    expect(withCredits.level).toBe(difficulty({ lines: song })!.level);
    expect(withCredits.speed).toBeLessThan(2);
  });
  it("タイムタグが前の行より早くても、行はファイルの順に出るとして数える", () => {
    // 3 行目（15 秒）は 2 行目（20 秒）のあとに出る。どの行も数秒は画面にいる
    const lines = [line(10, [kana(3)]), line(20, [kana(3)]), line(15, [kana(3)]), line(30, [kana(3)]), line(40, [kana(3)])];
    const d = difficulty({ lines })!;
    expect(d.level).toBe(1);
    expect(d.kana).toBe(15);
  });
  it("歌詞がなければ null", () => {
    expect(difficulty({ lines: [] })).toBeNull();
  });
  it("★の並び：5 までは枠つき、6 からは枠を超えて並べる", () => {
    expect(stars(3)).toBe("★★★☆☆");
    expect(stars(5)).toBe("★★★★★");
    expect(stars(7)).toBe("★★★★★★★");
    expect(starParts(7)).toEqual({ frame: "★★★★★", over: "★★" });
    expect(starParts(2)).toEqual({ frame: "★★☆☆☆", over: "" });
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
    const {
      songs: [imported],
      skipped,
    } = parseRecordsFile(JSON.stringify(exportRecords([b], "x")));
    expect(skipped).toBe(0);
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
