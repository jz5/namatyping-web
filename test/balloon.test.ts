// @vitest-environment jsdom
/**
 * ボタンの説明の吹き出し（src/balloon.ts）
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bandBeside, installBalloons, placeBalloon, splitTip } from "../src/balloon";

describe("説明の分け方", () => {
  it("全角コロンの前を見出しにする", () => {
    expect(splitTip("置換ファイル生成：歌詞ファイルから作ります")).toEqual({ heading: "置換ファイル生成", body: "歌詞ファイルから作ります" });
  });
  it("コロンがなければ本文だけ", () => {
    expect(splitTip("音量")).toEqual({ heading: "", body: "音量" });
  });
});

describe("吹き出しの位置", () => {
  const view = { width: 1000, height: 600 };
  const size = { width: 200, height: 50 };

  it("ふだんはボタンの下に、中央をそろえて出す", () => {
    const p = placeBalloon({ left: 400, right: 440, top: 10, bottom: 40 }, size, view);
    expect(p).toEqual({ left: 320, top: 48, above: false, arrowX: 100 });
  });
  it("下に入らなければ上に出す", () => {
    const p = placeBalloon({ left: 400, right: 440, top: 560, bottom: 590 }, size, view);
    expect(p.above).toBe(true);
    expect(p.top).toBe(560 - 8 - 50);
  });
  it("右端からはみ出さない。三角はボタンを指したまま", () => {
    const p = placeBalloon({ left: 960, right: 990, top: 10, bottom: 40 }, size, view);
    expect(p.left).toBe(1000 - 200 - 8);
    expect(p.arrowX).toBe(975 - p.left);
  });
});

describe("配信用の画面に重ねない", () => {
  const view = { width: 1200, height: 800 };
  const screen = { left: 100, top: 60, right: 900, bottom: 510 };

  it("画面の右の操作パネルのボタンは、画面より右に収める", () => {
    const target = { left: 920, right: 1000, top: 100, bottom: 130 };
    const band = bandBeside(target, screen, view)!;
    expect(band).toEqual({ left: 908, right: 1192 });
    const p = placeBalloon(target, { width: 260, height: 60 }, view, band);
    expect(p.left).toBeGreaterThanOrEqual(908);
    expect(p.left + 260).toBeLessThanOrEqual(1192);
    // 三角はボタンを指す
    expect(p.left + p.arrowX).toBe(960);
  });
  it("画面の左の欄のボタンは、画面より左に収める", () => {
    const band = bandBeside({ left: 10, right: 80, top: 100, bottom: 130 }, screen, view);
    expect(band).toEqual({ left: 8, right: 92 });
  });
  it("画面の上や下のボタン（ヘッダーなど）や、画面がないときは狭めない", () => {
    expect(bandBeside({ left: 400, right: 440, top: 10, bottom: 40 }, screen, view)).toBeNull();
    expect(bandBeside({ left: 920, right: 1000, top: 100, bottom: 130 }, null, view)).toBeNull();
  });
});

describe("吹き出しを出す", () => {
  beforeAll(() => installBalloons(document));
  afterEach(() => vi.useRealTimers());

  const balloon = () => document.querySelector<HTMLElement>(".balloon");
  function hover(el: Element) {
    el.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
  }

  it("マウスを乗せると少し待って出し、title はブラウザのツールチップに出さない", () => {
    vi.useFakeTimers();
    document.body.insertAdjacentHTML("beforeend", `<button id="b1" title="設定：画面の大きさなど" aria-label="設定"></button>`);
    const b = document.getElementById("b1")!;
    hover(b);
    expect(b.hasAttribute("title")).toBe(false);
    expect(b.getAttribute("aria-description")).toBe("設定：画面の大きさなど");
    expect(balloon()?.hidden ?? true).toBe(true);
    vi.advanceTimersByTime(300);
    expect(balloon()!.hidden).toBe(false);
    expect(balloon()!.querySelector("b")!.textContent).toBe("設定");
    expect(balloon()!.querySelector("span")!.textContent).toBe("画面の大きさなど");

    b.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }));
    expect(balloon()!.hidden).toBe(true);
  });

  it("ボタンの中のアイコンに乗せても、ボタンの説明を出す", () => {
    vi.useFakeTimers();
    document.body.insertAdjacentHTML("beforeend", `<button id="b2" title="ログアウト"><svg></svg></button>`);
    hover(document.querySelector("#b2 svg")!);
    vi.advanceTimersByTime(300);
    expect(balloon()!.hidden).toBe(false);
    expect(balloon()!.textContent).toBe("ログアウト");
  });

  it("タッチでは出さない", () => {
    vi.useFakeTimers();
    document.body.insertAdjacentHTML("beforeend", `<button id="b3" title="音量"></button>`);
    document.dispatchEvent(new PointerEvent("pointerdown"));
    document.getElementById("b3")!.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "touch" }));
    vi.advanceTimersByTime(300);
    expect(balloon()!.hidden).toBe(true);
  });

  it("配信用の画面の中は title のままにする（配信用ウィンドウでも説明が出るように）", () => {
    document.body.insertAdjacentHTML("beforeend", `<div class="nt-screen"><button id="b4" title="文字を大きく"></button></div>`);
    const b = document.getElementById("b4")!;
    hover(b);
    expect(b.getAttribute("title")).toBe("文字を大きく");
  });

  it("説明の文字は HTML として扱わない", () => {
    vi.useFakeTimers();
    document.body.insertAdjacentHTML("beforeend", `<button id="b5" title="&lt;img src=x&gt;"></button>`);
    hover(document.getElementById("b5")!);
    vi.advanceTimersByTime(300);
    expect(balloon()!.querySelector("img")).toBeNull();
    expect(balloon()!.textContent).toBe("<img src=x>");
  });

  it("待つあいだに要素が消えたり隠れたりしたら出さない", () => {
    vi.useFakeTimers();
    document.body.insertAdjacentHTML("beforeend", `<button id="b6" title="消えるボタン"></button>`);
    const b = document.getElementById("b6")!;
    hover(b);
    b.remove();
    vi.advanceTimersByTime(300);
    expect(balloon()!.hidden).toBe(true);
  });
});
