// @vitest-environment jsdom
/**
 * 画面を別のウィンドウへ移すときの再生位置（src/player.ts の keepStateDuring）
 */
import { beforeAll, describe, expect, it } from "vitest";
import { MediaPlayer } from "../src/player";

/** 動画要素の代わり。ブラウザが移した要素を読み込み直す様子をまねる */
class FakeMedia extends EventTarget {
  currentTime = 0;
  playbackRate = 1;
  volume = 1;
  readyState = 4;
  paused = true;
  ended = false;
  error = null;
  hidden = true;
  preload = "";
  src = "";
  plays = 0;
  play() {
    this.paused = false;
    this.plays++;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
  load() {}
  removeAttribute() {}
  /** 読み込み直し：位置が先頭に戻り、止まる。少しあとでメタデータを読み終える */
  reset() {
    this.currentTime = 0;
    this.playbackRate = 1;
    this.paused = true;
    this.readyState = 0;
    this.dispatchEvent(new Event("emptied"));
  }
  loaded() {
    this.readyState = 1;
    this.dispatchEvent(new Event("loadedmetadata"));
  }
}

function setup() {
  const el = new FakeMedia();
  const p = new MediaPlayer(el as unknown as HTMLVideoElement);
  p.load(new File(["x"], "a.wav"), false);
  p.play();
  p.speed = 1.5;
  el.currentTime = 12.3;
  return { el, p };
}

beforeAll(() => {
  URL.createObjectURL ??= () => "blob:test";
  URL.revokeObjectURL ??= () => {};
});

describe("画面を移すときの再生位置", () => {
  it("読み込み直したら、移す前の位置・速さに戻して再生を続ける", async () => {
    const { el, p } = setup();
    const done = p.keepStateDuring(() => {}, 50);
    el.reset();
    el.loaded();
    expect(await done).toBe(true);
    expect(el.currentTime).toBe(12.3);
    expect(el.playbackRate).toBe(1.5);
    expect(el.paused).toBe(false);
  });

  it("続けて移しても（配信用ウィンドウ → 最前面）、最初に覚えた位置に戻す", async () => {
    const { el, p } = setup();
    const first = p.keepStateDuring(() => {}, 50);
    el.reset(); // 1 回目の読み込み直しが終わる前に
    const second = p.keepStateDuring(() => {}, 50); // 2 回目を移す
    el.loaded();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(el.currentTime).toBe(12.3);
  });

  it("読み込み直すまでに進んだ分は、進んだ位置に戻す", async () => {
    const { el, p } = setup();
    const done = p.keepStateDuring(() => {}, 50);
    el.currentTime = 12.6;
    el.dispatchEvent(new Event("timeupdate"));
    el.reset();
    el.loaded();
    await done;
    expect(el.currentTime).toBe(12.6);
  });

  it("読み込み直さなければ、位置はそのまま", async () => {
    const { el, p } = setup();
    const done = p.keepStateDuring(() => {
      el.currentTime = 12.4; // 移している間にも進む
    }, 10);
    expect(await done).toBe(true);
    expect(el.currentTime).toBe(12.4);
  });

  it("移している最中に曲を閉じたら、位置を戻さない", async () => {
    const { el, p } = setup();
    const done = p.keepStateDuring(() => {}, 50);
    el.reset();
    p.close();
    el.loaded();
    await done;
    expect(el.currentTime).toBe(0);
  });

  it("移している最中に音量や速度を変えたら、読み込み直したあとも変えた値を保つ", async () => {
    const { el, p } = setup();
    p.volume = 0.8;
    const done = p.keepStateDuring(() => {}, 50);
    el.reset();
    p.volume = 0.3;
    p.speed = 2;
    el.loaded();
    await done;
    expect(el.volume).toBe(0.3);
    expect(el.playbackRate).toBe(2);
  });

  it("移している最中に seek() したら、読み込み直したあとも seek 先の位置を保つ", async () => {
    const { el, p } = setup();
    const done = p.keepStateDuring(() => {}, 50);
    el.reset();
    p.seek(45);
    el.loaded();
    await done;
    expect(el.currentTime).toBe(45);
  });
});
