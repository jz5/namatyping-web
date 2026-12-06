// @vitest-environment jsdom
/**
 * 設定の保存と読み込み（src/core/settings.ts）
 */
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, loadSettings, normalizeColor, saveSettings } from "../src/core/settings";

describe("文字の色", () => {
  beforeEach(() => localStorage.clear());

  it("#rrggbb だけを受け付け、小文字にそろえる", () => {
    expect(normalizeColor("#FFA500")).toBe("#ffa500");
    expect(normalizeColor("orange")).toBeNull();
    expect(normalizeColor("#fff")).toBeNull();
  });

  it("保存した色を読み、壊れた色は既定の色に戻す", () => {
    saveSettings({ ...DEFAULT_SETTINGS, lyricColor: "#123456", timeColor: "javascript:", chromaColor: "#0000FF" });
    const s = loadSettings();
    expect(s.lyricColor).toBe("#123456");
    expect(s.timeColor).toBe(DEFAULT_SETTINGS.timeColor);
    expect(s.chromaColor).toBe("#0000ff");
  });

  it("前の版で保存した設定（色やフォントの項目がない）も読める", () => {
    localStorage.setItem("namatyping.settings", JSON.stringify({ lyricFontSize: 24 }));
    const s = loadSettings();
    expect(s.lyricFontSize).toBe(24);
    expect(s.titleFontFamily).toBe("");
    expect(s.lyricSungColor).toBe("#ffa500");
  });
});
