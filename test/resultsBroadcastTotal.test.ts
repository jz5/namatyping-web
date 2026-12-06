// @vitest-environment jsdom
/**
 * 結果のページの「この放送の合計ランキング」（play/results.html と src/results.ts）
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

const data = {
  title: "2 曲目",
  playedAt: "2026-12-06T12:10:00.000Z",
  createdAt: "2026-12-06T12:15:00.000Z",
  expiresAt: "2027-01-05T12:15:00.000Z",
  ranking: [{ rank: 1, name: "たろう", score: 900, previousRank: null, totalScore: 1700, results: [] }],
  broadcast: [
    { id: "Aaaaaaaaaa", title: "", playedAt: "2026-12-06T12:00:00.000Z" },
    { id: "Bbbbbbbbbb", title: "2 曲目", playedAt: "2026-12-06T12:10:00.000Z" },
    { id: "Cccccccccc", title: "3 曲目", playedAt: "2026-12-06T12:20:00.000Z" },
  ],
};
const partial = {
  songs: [
    {
      id: "Aaaaaaaaaa",
      title: "",
      playedAt: "2026-12-06T12:00:00.000Z",
      ranking: [
        { name: "たろう", score: 800 },
        { name: "はなこ", score: 900 },
      ],
    },
    { id: "Bbbbbbbbbb", title: "2 曲目", playedAt: "2026-12-06T12:10:00.000Z", ranking: [{ name: "たろう", score: 900 }] },
  ],
  missing: 1,
};

const broadcastResponses: (() => Response)[] = [];
const fetchMock = vi.fn(async (url: string) => {
  if (url === "/play/api/results/Bbbbbbbbbb") return Response.json(data);
  expect(url).toBe("/play/api/results/Bbbbbbbbbb/broadcast");
  return broadcastResponses.shift()!();
});

beforeAll(async () => {
  const html = readFileSync(join(import.meta.dirname, "../play/results.html"), "utf8");
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("</body>"));
  history.replaceState(null, "", "/play/r/Bbbbbbbbbb");
  vi.stubGlobal("fetch", fetchMock);
  await import("../src/results");
  await vi.waitFor(() => expect(document.getElementById("broadcast-section")!.hidden).toBe(false));
});

const btn = () => document.getElementById("broadcast-total-btn") as HTMLButtonElement;
const section = () => document.getElementById("broadcast-total-section")!;
const broadcastCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/broadcast")).length;

describe("この放送の合計ランキング", () => {
  it("読み込めなければメッセージを出し、もう一度押せる", async () => {
    broadcastResponses.push(() => Response.json({ error: "採点結果が見つかりません" }, { status: 404 }));
    btn().click();
    await vi.waitFor(() => expect(document.getElementById("message")!.textContent).toBe("採点結果が見つかりません"));
    expect(section().hidden).toBe(true);
    expect(btn().disabled).toBe(false);
    expect(document.getElementById("ranking-section")!.hidden).toBe(false);
  });

  it("サーバーがまとめた名前と点数を 1 回で読み、欠けた曲の数を出す", async () => {
    broadcastResponses.push(() => Response.json(partial));
    btn().click();
    await vi.waitFor(() => expect(section().hidden).toBe(false));
    expect(document.getElementById("message")!.textContent).toBe("");
    expect(document.getElementById("broadcast-total-meta")!.textContent).toBe(
      "3 曲中 2 曲を集計（1 曲は読み込めませんでした）・参加 2 人・各曲 1000 点満点の合計",
    );
    const head = [...document.querySelectorAll("#broadcast-total-head th")].map((th) => th.textContent);
    expect(head).toEqual(["順位", "名前", "合計", "曲数", "1. （曲名なし）", "2. 2 曲目"]);
    const rows = [...document.querySelectorAll("#broadcast-total-body tr")].map((tr) => [...tr.children].map((td) => td.textContent));
    expect(rows).toEqual([
      ["1 位", "たろう", "1700", "2", "800", "900"],
      ["2 位", "はなこ", "900", "1", "900", "—"],
    ]);
  });

  it("欠けた結果は取っておかず、開き直すと読み直す。すべて読めたら取っておく", async () => {
    btn().click(); // 曲のランキングに戻る
    expect(section().hidden).toBe(true);
    const before = broadcastCalls();
    broadcastResponses.push(() => Response.json({ ...partial, missing: 0 }));
    btn().click();
    await vi.waitFor(() => expect(section().hidden).toBe(false));
    expect(broadcastCalls()).toBe(before + 1);
    expect(document.getElementById("broadcast-total-meta")!.textContent).toMatch(/^2 曲を集計・/);
    btn().click();
    btn().click();
    expect(section().hidden).toBe(false);
    expect(broadcastCalls()).toBe(before + 1);
  });
});
