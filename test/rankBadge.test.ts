// @vitest-environment jsdom
/**
 * 順位の飾り（src/rankBadge.ts）
 */
import { describe, expect, it } from "vitest";
import { cupSvg, rankChange, rankChangeElement } from "../src/rankBadge";

describe("順位の飾り", () => {
  it("1〜3 位だけカップを出す", () => {
    expect(cupSvg(1)!.getAttribute("aria-label")).toBe("金のカップ");
    expect(cupSvg(3)!.getAttribute("aria-label")).toBe("銅のカップ");
    expect(cupSvg(4)).toBeNull();
    expect(cupSvg(null)).toBeNull();
  });

  it("前回順位と比べて、上がった・下がった・同じ", () => {
    expect(rankChange(1, 3)).toEqual({ dir: "up", diff: 2 });
    expect(rankChange(4, 2)).toEqual({ dir: "down", diff: 2 });
    expect(rankChange(2, 2)).toEqual({ dir: "same", diff: 0 });
    expect(rankChange(2, null)).toBeNull();
    const up = rankChangeElement(1, 3)!;
    expect(up.textContent).toBe("2");
    expect(up.querySelector("svg")).not.toBeNull();
    expect(up.className).toBe("rank-change rank-up");
    expect(rankChangeElement(4, 2)!.getAttribute("aria-label")).toBe("前回より 2 位下がった");
    expect(rankChangeElement(1, null)).toBeNull();
  });
});
