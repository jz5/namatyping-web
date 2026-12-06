/**
 * 曲の再生終了時のお知らせと自動終了（Web 版で追加）
 *
 * 音声・動画が最後まで再生されたときにステータスでお知らせする。
 * 設定（autoStopDelaySeconds）で待ち秒数が選ばれていれば、最後の一打を待ってから自動で終了してランキングを出す。
 */
import type { Game } from "./core/game";

export class AutoStopController {
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly game: Game) {
    game.on("state", () => {
      if (!game.playing) this.cancel();
    });
    game.on("settings", () => {
      if (game.settings.autoStopDelaySeconds === 0) this.cancel();
    });
  }

  /** メディアが最後まで再生された（ended）ときに呼ぶ */
  onMediaEnded(): void {
    if (!this.game.playing) return;
    this.cancel();
    const delay = this.game.settings.autoStopDelaySeconds;
    if (delay <= 0) {
      this.game.setStatus("曲が終わりました。「終了してランキング」でランキングを表示できます");
      return;
    }
    this.game.setStatus(`曲が終わりました。${delay} 秒後に自動でランキングを表示します`);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.game.playing) this.game.stop();
    }, delay * 1000);
  }

  /** 自動終了の待機を取り消す */
  cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  get pending(): boolean {
    return this.timer !== null;
  }
}
