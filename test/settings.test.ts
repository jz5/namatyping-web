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

  it("クロマキーの色の「透過」を保存して読める", () => {
    saveSettings({ ...DEFAULT_SETTINGS, chromaColor: "transparent" });
    expect(loadSettings().chromaColor).toBe("transparent");
    saveSettings({ ...DEFAULT_SETTINGS, chromaColor: "TRANSPARENT" });
    expect(loadSettings().chromaColor).toBe(DEFAULT_SETTINGS.chromaColor);
  });

  it("前の版で保存した設定（色やフォントの項目がない）も読める", () => {
    localStorage.setItem("namatyping.settings", JSON.stringify({ lyricFontSize: 24 }));
    const s = loadSettings();
    expect(s.lyricFontSize).toBe(24);
    expect(s.titleFontFamily).toBe("");
    expect(s.lyricSungColor).toBe("#ffa500");
  });

  it("壊れた数値や範囲外の設定は安全な範囲に丸める", () => {
    localStorage.setItem(
      "namatyping.settings",
      JSON.stringify({
        recentLyricLineCount: 0,
        lyricFontSize: 999,
        messageFontSize: -5,
        volume: 3,
        bottomGridOpacity: -0.5,
        windowWidth: 100,
        windowHeight: 99999,
        singlePlayTextBoxFontSize: 13,
        mediaStretch: "broken",
      }),
    );
    const s = loadSettings();
    expect(s.recentLyricLineCount).toBe(1);
    expect(s.lyricFontSize).toBe(34);
    expect(s.messageFontSize).toBe(11);
    expect(s.volume).toBe(1);
    expect(s.bottomGridOpacity).toBe(0);
    expect(s.windowWidth).toBe(640);
    expect(s.windowHeight).toBe(2160);
    expect(s.singlePlayTextBoxFontSize).toBe(DEFAULT_SETTINGS.singlePlayTextBoxFontSize);
    expect(s.mediaStretch).toBe(DEFAULT_SETTINGS.mediaStretch);
  });
});
