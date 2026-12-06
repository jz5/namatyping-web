/**
 * 曲の再生終了時のお知らせと自動終了（Web 版で追加）
 *
 * 音声・動画が最後まで再生されたときにステータスでお知らせする。
 * 設定（autoStopDelaySeconds）で待ち秒数が選ばれていれば、その秒数のあいだ入力を受け付けてから、自動で終了してランキングを出す。
 * セットリストの途中（次の曲がある）では自動で終了しない。曲ごとのランキングを出さずに「終了して次の曲へ」で続け、
 * 最後にまとめて発表できるようにするため。
 */
import type { Game } from "./core/game";

const MANUAL_MESSAGE = "曲が終わりました。「終了してランキング」でランキングを表示できます";
const SETLIST_MESSAGE = "曲が終わりました。「終了して次の曲へ」で続けるか、「終了してランキング」でランキングを表示できます";

export interface TimerHost {
  setTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(id: ReturnType<typeof setTimeout>): void;
}

const defaultTimerHost: TimerHost = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
};

export class AutoStopController {
  private timer: { host: TimerHost; id: ReturnType<typeof setTimeout> } | null = null;
  private deadline: number | null = null;

  /**
   * @param hasNextInSetlist セットリストの中の曲を流していて、次の曲があるか
   * @param getTimerHost タイマーを動かすウィンドウ（別ウィンドウ表示中はそちらを使う）
   */
  constructor(
    private readonly game: Game,
    private readonly hasNextInSetlist: () => boolean = () => false,
    private readonly getTimerHost: () => TimerHost = () => defaultTimerHost,
  ) {
    game.on("state", () => {
      if (!game.playing) this.cancel();
    });
    game.on("settings", () => {
      // 待っている間に「手動」に戻したら、自動で出すというお知らせも手動の案内に戻す
      if (game.settings.autoStopDelaySeconds === 0 && this.pending) {
        this.cancel();
        game.setStatus(MANUAL_MESSAGE);
      }
    });
  }

  /** メディアが最後まで再生された（ended）ときに呼ぶ */
  onMediaEnded(): void {
    if (!this.game.playing) return;
    this.cancel();
    if (this.hasNextInSetlist()) {
      this.game.setStatus(SETLIST_MESSAGE);
      return;
    }
    const delay = this.game.settings.autoStopDelaySeconds;
    if (delay <= 0) {
      this.game.setStatus(MANUAL_MESSAGE);
      return;
    }
    this.game.setStatus(`曲が終わりました。${delay} 秒後に自動でランキングを表示します`);
    this.deadline = Date.now() + delay * 1000;
    this.schedule(delay * 1000);
  }

  /** 表示先のウィンドウが変わったら、待機中のタイマーを新しいウィンドウへ移し直す */
  migrate(): void {
    if (this.deadline === null || !this.timer) return;
    const host = this.getTimerHost();
    if (host === this.timer.host) return;
    this.timer.host.clearTimeout(this.timer.id);
    this.timer = null;
    this.schedule(Math.max(0, this.deadline - Date.now()));
  }

  private schedule(ms: number): void {
    const host = this.getTimerHost();
    const id = host.setTimeout(() => {
      this.timer = null;
      this.deadline = null;
      if (this.game.playing) this.game.stop();
    }, ms);
    this.timer = { host, id };
  }

  /** 自動終了の待機を取り消す */
  cancel(): void {
    if (this.timer !== null) {
      this.timer.host.clearTimeout(this.timer.id);
      this.timer = null;
    }
    this.deadline = null;
  }

  get pending(): boolean {
    return this.timer !== null;
  }
}
