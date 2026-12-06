// @vitest-environment jsdom
/**
 * 参加者が見る採点結果のページ（play/results.html と src/results.ts）
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

const data = {
  title: "テスト曲",
  playedAt: "2026-12-06T12:00:00.000Z",
  createdAt: "2026-12-06T12:10:00.000Z",
  expiresAt: "2027-01-05T12:10:00.000Z",
  ranking: [
    {
      rank: 1,
      name: "<img src=x onerror=alert(1)>たろう",
      score: 900,
      previousRank: null,
      totalScore: 900,
      results: [
        { no: 12, rating: "Great", line: 0, word: 0, count: null, time: 12.3 },
        { no: null, rating: "Skip", line: 0, word: 1, count: 2, time: 12.3 },
        { no: 13, rating: "None", line: 1, word: 0, count: null, time: 75 },
      ],
    },
  ],
};

beforeAll(async () => {
  const html = readFileSync(join(import.meta.dirname, "../play/results.html"), "utf8");
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("</body>"));
  history.replaceState(null, "", "/play/r/Abcdefghij");
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      expect(url).toBe("/play/api/results/Abcdefghij");
      return Response.json(data);
    }),
  );
  await import("../src/results");
  await vi.waitFor(() => expect(document.getElementById("ranking-section")!.hidden).toBe(false));
});

describe("採点結果のページ", () => {
  it("曲名と参加人数を出す", () => {
    expect(document.getElementById("title")!.textContent).toBe("♪ テスト曲");
    expect(document.getElementById("meta")!.textContent).toContain("参加 1 人");
  });

  it("名前は文字として出し、HTML として扱わない", () => {
    expect(document.querySelector("#ranking img")).toBeNull();
    expect(document.querySelector("#ranking button")!.textContent).toBe(data.ranking[0].name);
  });

  it("名前を選ぶと、判定の履歴を歌詞の場所と時間で出す", () => {
    document.querySelector<HTMLButtonElement>("#ranking button")!.click();
    const rows = [...document.querySelectorAll("#detail tr")].map((tr) => [...tr.children].map((td) => td.textContent));
    expect(rows).toEqual([
      ["12", "Great!", "1 行目の 1 語目", "0:12"],
      ["", "スキップ", "1 行目の 2 語目から 2 語を飛ばした", "0:12"],
      ["13", "外れ", "2 行目の 1 語目を打つところ", "1:15"],
    ]);
    expect(document.getElementById("detail-summary")!.textContent).toContain("Great 1・Good 0・飛ばした語 2・外れ 1");
  });

  it("X にポストする文には、順位と点数を入れ、打った言葉は入れない", () => {
    const href = document.querySelector<HTMLAnchorElement>("#share-x")!.href;
    const text = new URL(href).searchParams.get("text")!;
    expect(href).toMatch(/^https:\/\/x\.com\/intent\/post\?/);
    expect(text).toContain("「テスト曲」で 1 位・900 点");
    expect(new URL(href).searchParams.get("url")).toContain("/play/r/Abcdefghij");
  });

  it("名前で探せる（ひらがな・カタカナ、全角・半角を区別しない）。1 人に絞れたら判定も出す", () => {
    document.getElementById("detail-section")!.hidden = true;
    const input = document.querySelector<HTMLInputElement>("#name-search")!;
    input.value = "タロウ";
    input.dispatchEvent(new Event("input"));
    expect(document.querySelector<HTMLTableRowElement>("#ranking tr")!.hidden).toBe(false);
    expect(document.getElementById("search-count")!.textContent).toBe("1 人");
    expect(document.getElementById("detail-section")!.hidden).toBe(false);
    input.value = "はなこ";
    input.dispatchEvent(new Event("input"));
    expect(document.querySelector<HTMLTableRowElement>("#ranking tr")!.hidden).toBe(true);
    expect(document.getElementById("search-count")!.textContent).toBe("見つかりません");
  });

  it("打った言葉の欄はない（歌詞を載せないため）", () => {
    const headers = [...document.querySelectorAll("#detail-section th")].map((th) => th.textContent);
    expect(headers).not.toContain("打った言葉");
  });
});
