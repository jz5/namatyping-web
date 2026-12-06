/**
 * 採点結果の控え（src/plays.ts）。配信ごとのまとめと、何曲かの合計
 */
import { describe, expect, it } from "vitest";
import { groupByBroadcast, parsePlaysFile, playFileName, playsFile, sheetText, toTsv, totals, type PlayLog } from "../src/plays";

function play(id: string, startedAt: string, programId: string, results: [string, string, number][]): PlayLog {
  return {
    id,
    startedAt,
    savedAt: startedAt,
    programId,
    programTitle: programId ? `番組 ${programId}` : "",
    songKey: null,
    title: `曲 ${id}`,
    level: 3,
    results: results.map(([userId, name, score], i) => ({ rank: i + 1, userId, name, score, great: 1, good: 0, skip: 0, none: 0 })),
  };
}

const p1 = play("1", "2026-12-06T12:00:00Z", "lv1", [["u1", "あ", 900], ["u2", "い", 800]]);
const p2 = play("2", "2026-12-06T12:10:00Z", "lv1", [["u2", "い2", 950], ["u3", "う", 100]]);
const p3 = play("3", "2026-12-06T13:30:00Z", "lv2", [["u1", "あ", 500]]);

describe("採点結果の控え", () => {
  it("配信（番組）ごとにまとめる。新しい配信が先、配信の中の曲は古い順", () => {
    const g = groupByBroadcast([p3, p2, p1]);
    expect(g.map((b) => b.programId)).toEqual(["lv2", "lv1"]);
    expect(g[1].plays.map((p) => p.id)).toEqual(["1", "2"]);
    expect(g[1].programTitle).toBe("番組 lv1");
    // 古く始まった配信（デモなど）に最新の曲が足されたら、その配信を先頭にする
    const p4 = play("4", "2026-12-06T14:00:00Z", "lv1", [["u1", "あ", 700]]);
    const g2 = groupByBroadcast([p3, p2, p1, p4]);
    expect(g2.map((b) => b.programId)).toEqual(["lv1", "lv2"]);
  });

  it("何曲かの合計。名前は新しい曲のもの、同点は同じ順位、参加していない曲は null", () => {
    const rows = totals([p1, p2, p3]);
    expect(rows.map((r) => [r.rank, r.userId, r.name, r.total, r.songs, r.scores])).toEqual([
      [1, "u2", "い2", 1750, 2, [800, 950, null]],
      [2, "u1", "あ", 1400, 2, [900, null, 500]],
      [3, "u3", "う", 100, 1, [null, 100, null]],
    ]);
    const tie = totals([play("a", "2026-01-01T00:00:00Z", "", [["x", "x", 10], ["y", "y", 10], ["z", "z", 5]])]);
    expect(tie.map((r) => r.rank)).toEqual([1, 1, 3]);
  });

  it("ファイルに書き出して読み戻せる。ほかのファイルは断る", () => {
    const text = JSON.stringify(playsFile([p1, p2], "2026-12-06T14:00:00Z"));
    expect(parsePlaysFile(text).map((p) => p.id)).toEqual(["1", "2"]);
    expect(() => parsePlaysFile('{"app":"namatyping-web","kind":"records","songs":[]}')).toThrow("採点結果のファイルではありません");
    expect(() => parsePlaysFile("not json")).toThrow("JSON");
  });

  it("ファイル名に使えない文字は _ にする", () => {
    expect(playFileName({ startedAt: "", title: 'a/b:c*"d' }, new Date(2026, 11, 6, 9, 5))).toBe("namatyping-20261206-0905-a_b_c__d.json");
  });

  it("タブ区切りにする（タブと改行は空白に）", () => {
    expect(toTsv([["a\tb", 1, null], ["c\nd", 2, 3]])).toBe("a b\t1\t\r\nc d\t2\t3\r\n");
  });

  it("数式として動く名前は、先頭に ' を付けて文字のままにする（数値はそのまま）", () => {
    expect(["=1+1", "+a", "-a", "@SUM(A1)", "\tx", "あ=1", -5].map(sheetText)).toEqual(["'=1+1", "'+a", "'-a", "'@SUM(A1)", "'\tx", "あ=1", "-5"]);
    expect(toTsv([['=HYPERLINK("x")', 10]])).toBe(`'=HYPERLINK("x")\t10\r\n`);
  });
});
