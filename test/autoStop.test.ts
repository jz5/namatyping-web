/**
 * 曲終了時の自動終了とお知らせ（src/autoStop.ts）
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { AutoStopController } from "../src/autoStop";
import { Game, type Player } from "../src/core/game";
import type { Lyrics } from "../src/core/lyrics";
import { DEFAULT_SETTINGS } from "../src/core/settings";

function setup(autoStopDelaySeconds: number, hasNextInSetlist = () => false) {
  const game = new Game({ ...DEFAULT_SETTINGS, autoStopDelaySeconds });
  const player: Player = { hasAudio: true, position: 0, duration: 10, play() {}, pause() {}, seek() {} };
  const lyrics: Lyrics = {
    title: "テスト曲",
    offset: 0,
    speed: 1,
    wipeEnabled: false,
    lines: [{ textWithTimeTag: "[00:00:00]あ", timePosition: 0, text: "あ", words: ["あ"], yomi: ["あ"] }],
    replacementWords: [],
    lyricsFile: "a.lrc",
    replacementWordsFile: "a.repl.txt",
    source: { label: "", names: () => [], get: async () => null },
  };
  game.player = player;
  game.load(lyrics);
  const ctrl = new AutoStopController(game, hasNextInSetlist);
  return { game, ctrl };
}

afterEach(() => vi.useRealTimers());

describe("曲終了時の自動終了とお知らせ", () => {
  it("既定（0 秒）では自動で終了せず、ステータスでお知らせする", () => {
    vi.useFakeTimers();
    const { game, ctrl } = setup(0);
    game.play();
    ctrl.onMediaEnded();
    expect(ctrl.pending).toBe(false);
    expect(game.playing).toBe(true);
    expect(game.statusMessage).toContain("曲が終わりました");
    vi.advanceTimersByTime(15000);
    expect(game.playing).toBe(true);
  });

  it("秒数を指定すると、指定秒数後に自動で終了してランキングを出す", () => {
    vi.useFakeTimers();
    const { game, ctrl } = setup(5);
    game.play();
    ctrl.onMediaEnded();
    expect(ctrl.pending).toBe(true);
    expect(game.statusMessage).toContain("5 秒後");
    vi.advanceTimersByTime(4999);
    expect(game.playing).toBe(true);
    vi.advanceTimersByTime(1);
    expect(game.playing).toBe(false);
    expect(ctrl.pending).toBe(false);
  });

  it("待機中に手動で終了したり設定を 0 に戻したりしたら自動終了を取り消す", () => {
    vi.useFakeTimers();
    const { game, ctrl } = setup(5);
    game.play();
    ctrl.onMediaEnded();
    expect(ctrl.pending).toBe(true);
    game.updateSettings({ autoStopDelaySeconds: 0 });
    expect(ctrl.pending).toBe(false);
    // 自動で出すというお知らせを、手動の案内に戻す
    expect(game.statusMessage).not.toContain("秒後");
    expect(game.statusMessage).toContain("「終了してランキング」");
    vi.advanceTimersByTime(6000);
    expect(game.playing).toBe(true);
  });

  it("セットリストに次の曲があるときは自動で終了せず、「終了して次の曲へ」も案内する", () => {
    vi.useFakeTimers();
    const { game, ctrl } = setup(3, () => true);
    game.play();
    ctrl.onMediaEnded();
    expect(ctrl.pending).toBe(false);
    expect(game.statusMessage).toContain("「終了して次の曲へ」");
    vi.advanceTimersByTime(5000);
    expect(game.playing).toBe(true);
  });

  it("再生中ではないとき（ランキング表示中の終了など）は何もしない", () => {
    const { game, ctrl } = setup(3);
    ctrl.onMediaEnded();
    expect(ctrl.pending).toBe(false);
    expect(game.statusMessage).toBe("");
  });

  it("待機中にウィンドウが切り替わったら、元のタイマーを止めて残り時間で新しいウィンドウに移す", () => {
    vi.useFakeTimers();
    const game = new Game({ ...DEFAULT_SETTINGS, autoStopDelaySeconds: 5 });
    game.player = { hasAudio: true, position: 0, duration: 10, play() {}, pause() {}, seek() {} };
    game.load({
      title: "テスト曲",
      offset: 0,
      speed: 1,
      wipeEnabled: false,
      lines: [{ textWithTimeTag: "[00:00:00]あ", timePosition: 0, text: "あ", words: ["あ"], yomi: ["あ"] }],
      replacementWords: [],
      lyricsFile: "a.lrc",
      replacementWordsFile: "a.repl.txt",
      source: { label: "", names: () => [], get: async () => null },
    });
    const makeHost = () => {
      const cleared: unknown[] = [];
      return {
        cleared,
        setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
        clearTimeout: (id: ReturnType<typeof setTimeout>) => {
          cleared.push(id);
          clearTimeout(id);
        },
      };
    };
    const hostA = makeHost();
    const hostB = makeHost();
    let current = hostA;
    const ctrl = new AutoStopController(game, () => false, () => current);

    game.play();
    ctrl.onMediaEnded();
    vi.advanceTimersByTime(2000);
    current = hostB;
    ctrl.migrate();
    expect(hostA.cleared).toHaveLength(1);
    expect(game.playing).toBe(true);
    vi.advanceTimersByTime(2999);
    expect(game.playing).toBe(true);
    vi.advanceTimersByTime(1);
    expect(game.playing).toBe(false);
  });
});
