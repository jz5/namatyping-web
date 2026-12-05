/**
 * 音声・動画の再生（Windows 版の MediaElement の代わり）
 *
 * 再生速度 0 は「止める」として扱う（ブラウザの playbackRate は 0 にできないことがあるため）。
 * 速度を 0 から戻すと、再生中だったなら再開する。
 */
import type { Player } from "./core/game";

const MIN_RATE = 0.0625;
const MAX_RATE = 16;

export class MediaPlayer implements Player {
  private url: string | null = null;
  private wantPlaying = false;
  private _speed = 1;

  constructor(readonly el: HTMLVideoElement) {
    el.preload = "auto";
  }

  /** メタデータを読めた（再生できる）か。Windows 版の HasAudio の代わり */
  get hasAudio(): boolean {
    return this.url !== null && this.el.readyState >= HTMLMediaElement.HAVE_METADATA && !this.el.error;
  }

  get position(): number {
    return this.el.currentTime;
  }

  get duration(): number {
    const d = this.el.duration;
    return Number.isFinite(d) ? d : 0;
  }

  get speed(): number {
    return this._speed;
  }

  set speed(v: number) {
    this._speed = v;
    if (v <= 0) {
      this.el.pause();
    } else {
      this.el.playbackRate = Math.min(MAX_RATE, Math.max(MIN_RATE, v));
      if (this.wantPlaying && this.el.paused) void this.el.play().catch(() => {});
    }
  }

  get volume(): number {
    return this.el.volume;
  }

  set volume(v: number) {
    this.el.volume = Math.min(1, Math.max(0, v));
  }

  load(file: File, isVideo: boolean): void {
    this.close();
    this.url = URL.createObjectURL(file);
    this.el.src = this.url;
    this.el.hidden = !isVideo;
    this.el.load();
  }

  close(): void {
    this.wantPlaying = false;
    this.el.pause();
    this.el.removeAttribute("src");
    this.el.load();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
  }

  play(): void {
    this.wantPlaying = true;
    if (this._speed > 0) void this.el.play().catch(() => {});
  }

  pause(): void {
    this.wantPlaying = false;
    this.el.pause();
  }

  seek(seconds: number): void {
    if (this.url === null) return;
    this.el.currentTime = Math.max(0, seconds);
  }

  /** 再生しているはずか（別ウィンドウへ移したときの再開に使う） */
  get playing(): boolean {
    return this.wantPlaying;
  }

  /** 止まっていたら再生し直す */
  resume(): Promise<void> {
    if (this.wantPlaying && this._speed > 0 && this.el.paused && !this.el.ended) return this.el.play();
    return Promise.resolve();
  }

  /**
   * 要素を別のドキュメントへ移す間、再生位置と再生状態を保つ。
   * ブラウザは移された動画要素を読み込み直し、再生位置が先頭に戻るため。
   * 再開できなかった（自動再生の制限など）ときは false で解決する。
   */
  keepStateDuring(move: () => void): Promise<boolean> {
    const time = this.el.currentTime;
    const rate = this.el.playbackRate;
    const volume = this.el.volume;
    move();
    if (this.url === null) return Promise.resolve(true);
    return new Promise((resolve) => {
      const restore = () => {
        this.el.currentTime = time;
        this.el.playbackRate = rate;
        this.el.volume = volume;
        this.resume().then(
          () => resolve(true),
          () => resolve(false),
        );
      };
      if (this.el.readyState >= HTMLMediaElement.HAVE_METADATA && this.el.currentTime === time) restore();
      else this.el.addEventListener("loadedmetadata", restore, { once: true });
    });
  }
}
