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
      const rate = Math.min(MAX_RATE, Math.max(MIN_RATE, v));
      this.el.playbackRate = rate;
      if (this.moving) this.moving.rate = rate;
      if (this.wantPlaying && this.el.paused) void this.el.play().catch(() => {});
    }
  }

  get volume(): number {
    return this.el.volume;
  }

  set volume(v: number) {
    const clamped = Math.min(1, Math.max(0, v));
    this.el.volume = clamped;
    if (this.moving) this.moving.volume = clamped;
  }

  load(file: File, isVideo: boolean): void {
    this.close();
    this.url = URL.createObjectURL(file);
    this.el.src = this.url;
    this.el.hidden = !isVideo;
    this.el.load();
  }

  close(): void {
    // 移している最中に閉じたら、位置を戻さない
    if (this.moving) {
      this.moving.reset = false;
      this.finishGuard(this.moving);
    }
    this.wantPlaying = false;
    this.el.pause();
    this.el.removeAttribute("src");
    this.el.hidden = true;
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
    const pos = Math.max(0, seconds);
    this.el.currentTime = pos;
    if (this.moving) this.moving.time = pos;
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

  /** 移している最中の、元の再生状態（続けて移したときも、最初に覚えた位置を使う） */
  private moving: MoveGuard | null = null;

  /**
   * 要素を別のドキュメントへ移す間、再生位置と再生状態を保つ。
   * ブラウザは移された要素を少し後で（非同期に）読み込み直し、再生位置が先頭に戻る。
   * 読み込み直したら（emptied → loadedmetadata）位置を戻す。しばらく読み込み直さなければそのまま続ける。
   * 再開できなかった（自動再生の制限など）ときは false で解決する。
   */
  keepStateDuring(move: () => void, quietMs = 1000): Promise<boolean> {
    if (this.url === null) {
      move();
      return Promise.resolve(true);
    }
    const g = this.moving ?? this.startGuard();
    move();
    // 移すたびに待ち直す（配信用ウィンドウ → このページ → 最前面 のように続けて移すとき）
    clearTimeout(g.quietTimer);
    g.quietTimer = setTimeout(() => {
      if (!g.reset) this.finishGuard(g);
    }, quietMs);
    return new Promise((resolve) => g.waiters.push(resolve));
  }

  private startGuard(): MoveGuard {
    const el = this.el;
    const g: MoveGuard = {
      time: el.currentTime,
      rate: el.playbackRate,
      volume: el.volume,
      reset: false,
      waiters: [],
      quietTimer: undefined,
      giveUpTimer: undefined,
      listeners: [],
    };
    const on = (type: string, fn: () => void) => {
      el.addEventListener(type, fn);
      g.listeners.push([type, fn]);
    };
    // 読み込み直すまでは再生が進むので、位置を覚え直す
    on("timeupdate", () => {
      if (!g.reset && el.readyState >= HTMLMediaElement.HAVE_METADATA) g.time = el.currentTime;
    });
    on("emptied", () => (g.reset = true));
    on("loadedmetadata", () => {
      if (g.reset) this.finishGuard(g);
    });
    // 読み込めないままなら、あきらめて結果だけ返す
    g.giveUpTimer = setTimeout(() => this.finishGuard(g), 10000);
    this.moving = g;
    return g;
  }

  private finishGuard(g: MoveGuard): void {
    if (this.moving !== g) return;
    this.moving = null;
    clearTimeout(g.quietTimer);
    clearTimeout(g.giveUpTimer);
    for (const [type, fn] of g.listeners) this.el.removeEventListener(type, fn);
    if (g.reset) {
      this.el.currentTime = g.time;
      this.el.playbackRate = g.rate;
      this.el.volume = g.volume;
    }
    const done = (ok: boolean) => {
      for (const w of g.waiters) w(ok);
    };
    this.resume().then(
      () => done(true),
      () => done(false),
    );
  }
}

interface MoveGuard {
  time: number;
  rate: number;
  volume: number;
  /** 読み込み直しが始まった（位置が先頭に戻った） */
  reset: boolean;
  waiters: ((ok: boolean) => void)[];
  quietTimer: ReturnType<typeof setTimeout> | undefined;
  giveUpTimer: ReturnType<typeof setTimeout> | undefined;
  listeners: [string, () => void][];
}
