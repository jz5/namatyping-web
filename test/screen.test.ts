// @vitest-environment jsdom
/**
 * 配信用の画面（src/screen.ts）とアイコン（src/icons.ts）
 */
import { describe, expect, it } from "vitest";
import { Game } from "../src/core/game";
import { DEFAULT_SETTINGS } from "../src/core/settings";
import { applyIcons, icon } from "../src/icons";
import { fontFamily, Screen } from "../src/screen";

describe("アイコン", () => {
  it("線画の SVG を作り、読み上げからは隠す", () => {
    const svg = icon("play");
    expect(svg.tagName).toBe("svg");
    expect(svg.classList.contains("icon")).toBe(true);
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.querySelector("path, rect, circle")).not.toBeNull();
  });

  it("<i data-icon> をアイコンに置き換える", () => {
    document.body.innerHTML = `<button><i data-icon="folder"></i>開く</button>`;
    applyIcons(document);
    const button = document.querySelector("button")!;
    expect(button.querySelector("i")).toBeNull();
    expect(button.querySelector("svg.icon")).not.toBeNull();
    expect(button.textContent).toBe("開く");
  });

  it("別のウィンドウの document にも作れる（配信用ウィンドウへ画面を移すため）", () => {
    const other = document.implementation.createHTMLDocument("other");
    expect(icon("stop", other).ownerDocument).toBe(other);
  });
});

describe("フォントの指定", () => {
  it("空欄なら既定のフォント、指定があれば先頭に足す", () => {
    const base = fontFamily("");
    expect(fontFamily("Hiragino Maru Gothic ProN")).toBe(`"Hiragino Maru Gothic ProN", ${base}`);
  });

  it("CSS を壊す文字（引用符・バックスラッシュ・改行）は取り除く", () => {
    const base = fontFamily("");
    expect(fontFamily('a"; color: red; \\\n"b')).toBe(`"a; color: red; b", ${base}`);
  });
});

describe("配信用の画面", () => {
  function screen(settings = {}) {
    const game = new Game({ ...DEFAULT_SETTINGS, ...settings });
    const s = new Screen(game);
    return { game, root: s.root };
  }

  it("フォントの設定を CSS 変数で渡す", () => {
    const { game, root } = screen({ lyricFontFamily: "Test Font" });
    expect(root.style.getPropertyValue("--lyric-font")).toContain('"Test Font"');
    game.updateSettings({ messageFontFamily: "Log Font" });
    expect(root.style.getPropertyValue("--message-font")).toContain('"Log Font"');
  });

  it("操作パネルを出している間は、画面の上のボタンを出さない", () => {
    const { game, root } = screen();
    expect(root.classList.contains("nt-no-toolbars")).toBe(false);
    game.updateSettings({ showControlPanel: true });
    expect(root.classList.contains("nt-no-toolbars")).toBe(true);
  });

  it("画面の上のボタンはアイコンで、説明（aria-label）が付いている", () => {
    const { root } = screen();
    const buttons = [...root.querySelectorAll<HTMLButtonElement>(".nt-toolbar button")];
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) {
      expect(b.getAttribute("aria-label")).toBeTruthy();
    }
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toContain("ログを消す");
  });

  it("再生時間・曲名のフォントと、文字の色を CSS 変数で渡す。おかしな色は既定の色にする", () => {
    const { game, root } = screen({ timeFontFamily: "Time Font", titleFontFamily: "Title Font", lyricSungColor: "#00FF00" });
    expect(root.style.getPropertyValue("--time-font")).toContain('"Time Font"');
    expect(root.style.getPropertyValue("--title-font")).toContain('"Title Font"');
    expect(root.style.getPropertyValue("--lyric-sung-color")).toBe("#00ff00");
    expect(root.style.getPropertyValue("--message-color")).toBe("#ffffff");
    game.updateSettings({ rankingColor: "red; background: url(x)" });
    expect(root.style.getPropertyValue("--ranking-color")).toBe("#ffffff");
    game.updateSettings({ chromaColor: "#0000FF" });
    expect(root.style.getPropertyValue("--chroma-color")).toBe("#0000ff");
    game.updateSettings({ chromaColor: "invalid" });
    expect(root.style.getPropertyValue("--chroma-color")).toBe("#00ff00");
  });

  it("再生時間は、背景の四角ではなく輪郭（影）で見せる", () => {
    const { root } = screen();
    expect(root.querySelector(".nt-time")!.classList.contains("nt-shadow")).toBe(true);
  });

  it("公開した採点結果の QR コードを出し入れする", () => {
    const s = new Screen(new Game({ ...DEFAULT_SETTINGS }));
    const qr = () => s.root.querySelector<HTMLElement>(".nt-qr")!;
    expect(qr().hidden).toBe(true);
    expect(s.resultsQrShown).toBe(false);
    s.setResultsQr("https://namatyping.pronama.jp/play/r/Abcdefghij");
    expect(s.resultsQrShown).toBe(true);
    expect(qr().querySelector("svg path")!.getAttribute("d")).toMatch(/^M\d/);
    expect([...qr().querySelectorAll(".nt-qr-url")].map((e) => e.textContent)).toEqual(["namatyping.pronama.jp", "/play/r/Abcdefghij"]);
    s.setResultsQr(null);
    expect(qr().hidden).toBe(true);
    expect(qr().childElementCount).toBe(0);
  });
});

