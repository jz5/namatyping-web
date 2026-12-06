// @vitest-environment jsdom
/**
 * 操作パネル（src/controlPanel.ts）
 * パネルのボタンや選択肢が、Game の設定を変え、設定の変化がパネルに戻ってくるかを確かめる。
 */
import { beforeEach, describe, expect, it } from "vitest";
import { ControlPanel, SIZE_PRESETS } from "../src/controlPanel";
import { Game } from "../src/core/game";
import { DEFAULT_SETTINGS, LIMITS } from "../src/core/settings";

let game: Game;
let root: HTMLElement;

beforeEach(() => {
  document.body.replaceChildren();
  root = document.createElement("aside");
  document.body.append(root);
  game = new Game({ ...DEFAULT_SETTINGS, showControlPanel: true });
  new ControlPanel(game, root);
});

const byTitle = <T extends HTMLElement>(title: string) => {
  const el = root.querySelector<T>(`[title="${title}"]`);
  if (!el) throw new Error(`見つからない: ${title}`);
  return el;
};
const change = (sel: HTMLSelectElement, value: string) => {
  sel.value = value;
  sel.dispatchEvent(new Event("change"));
};

describe("操作パネル", () => {
  it("設定の showControlPanel で出し入れする", () => {
    expect(root.hidden).toBe(false);
    game.updateSettings({ showControlPanel: false });
    expect(root.hidden).toBe(true);
  });

  it("ログの表示の切り替えは、押した状態（aria-pressed）と設定がそろう", () => {
    const name = byTitle<HTMLButtonElement>("名前設定のメッセージを表示");
    const before = game.settings.showNameEntryMessages;
    expect(name.getAttribute("aria-pressed")).toBe(String(before));
    name.click();
    expect(game.settings.showNameEntryMessages).toBe(!before);
    expect(name.getAttribute("aria-pressed")).toBe(String(!before));
  });

  it("文字の大きさを − ＋ で変え、上限では ＋ を押せない", () => {
    const up = byTitle<HTMLButtonElement>("歌詞の文字を大きく");
    const down = byTitle<HTMLButtonElement>("歌詞の文字を小さく");
    const value = byTitle<HTMLOutputElement>("歌詞の文字の大きさ");
    const start = game.settings.lyricFontSize;
    up.click();
    expect(game.settings.lyricFontSize).toBe(start + 1);
    expect(value.textContent).toBe(String(start + 1));
    down.click();
    expect(game.settings.lyricFontSize).toBe(start);

    game.updateSettings({ lyricFontSize: LIMITS.maxFontSize });
    expect(up.disabled).toBe(true);
    expect(down.disabled).toBe(false);
  });

  it("「ログを消す」ボタンでログが空になる", () => {
    game.showVersionInformation();
    expect(game.messages.length).toBeGreaterThan(0);
    const clear = byTitle<HTMLButtonElement>("ログを消す");
    expect(clear.textContent).toBe("ログを消す");
    expect(clear.querySelector("svg.icon")).not.toBeNull();
    clear.click();
    expect(game.messages).toEqual([]);
  });

  it("歌詞の行数を選べる", () => {
    const sel = byTitle<HTMLSelectElement>("歌詞を表示する行数");
    expect(sel.options.length).toBe(LIMITS.maxRecentLyricLineCount);
    change(sel, "2");
    expect(game.settings.recentLyricLineCount).toBe(2);
  });

  it("画面の大きさを候補から選べ、候補にない大きさも選んだ状態で出す", () => {
    const sel = byTitle<HTMLSelectElement>("画面の大きさ（幅×高さ）。ほかの大きさは、設定の「画面」で数字で指定できます");
    expect(sel.options.length).toBe(SIZE_PRESETS.length);
    change(sel, "1280x720");
    expect([game.settings.windowWidth, game.settings.windowHeight]).toEqual([1280, 720]);

    // 設定ダイアログで入れた大きさ
    game.updateSettings({ windowWidth: 1000, windowHeight: 500 });
    expect(sel.value).toBe("1000x500");
    expect([...sel.options].map((o) => o.text)).toContain("1000×500");

    // 候補に戻すと、候補にない大きさは消える
    change(sel, "800x450");
    expect(sel.options.length).toBe(SIZE_PRESETS.length);
  });

  it("画像・動画の表示方法を選べる", () => {
    const sel = byTitle<HTMLSelectElement>("曲の画像・動画の表示方法");
    change(sel, "fill");
    expect(game.settings.mediaStretch).toBe("fill");
    game.updateSettings({ mediaStretch: "uniform" });
    expect(sel.value).toBe("uniform");
  });
});
