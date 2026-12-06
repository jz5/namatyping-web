/**
 * 採点結果の別ウィンドウ（Web 版で追加）
 *
 * 採点結果のダイアログの表（順位と判定）を別のウィンドウに移して出す。配信ソフトでそのウィンドウを映せる。
 * 閉じると、表をダイアログに戻す。要素をそのまま移すので、行を選ぶ操作も別ウィンドウでそのまま使える。
 */
import { openStyledPopup } from "./broadcast";

export class ResultsWindow {
  private win: Window | null = null;
  private timer: number | undefined;
  private opening: Promise<void> | null = null;

  constructor(
    /** 移す中身（表） */
    private readonly content: HTMLElement,
    /** 戻す場所（ダイアログの中） */
    private readonly home: HTMLElement,
    private readonly onChange: (open: boolean) => void,
  ) {
    window.addEventListener("pagehide", () => this.close());
  }

  get isOpen(): boolean {
    return this.win !== null && !this.win.closed;
  }

  open(): Promise<void> {
    if (this.opening) return this.opening;
    const p = this.doOpen().finally(() => {
      if (this.opening === p) this.opening = null;
    });
    this.opening = p;
    return p;
  }

  private async doOpen(): Promise<void> {
    if (this.isOpen) {
      this.win!.focus();
      return;
    }
    const win = await openStyledPopup("namatyping-results", 900, 520, "採点結果 - ニコ生タイピング");
    this.win = win;
    // screen.html の黒い背景（配信用の画面のためのもの）は使わない
    win.document.body.removeAttribute("style");
    win.document.body.className = "results-window";
    win.document.body.append(this.content);
    win.addEventListener("pagehide", () => {
      if (this.win === win) this.returnHome();
    });
    // pagehide が来ない場合に備えて、閉じたかを見張る
    clearInterval(this.timer);
    this.timer = window.setInterval(() => {
      if (this.win?.closed) this.returnHome();
    }, 500);
    this.onChange(true);
  }

  close(): void {
    const win = this.win;
    this.returnHome();
    win?.close();
  }

  private returnHome(): void {
    if (!this.win) return;
    clearInterval(this.timer);
    this.win = null;
    this.home.append(this.content);
    this.onChange(false);
  }
}
