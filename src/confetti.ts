/**
 * 紙吹雪（Web 版で追加）
 *
 * 配信用の画面の上にキャンバスを重ねて描く。配信の映像が崩れない（ブロックノイズにならない）ように、
 *   - 破片は大きめで数は少なく、ゆっくり落とす（細かいものがたくさん速く動くと、圧縮しきれずに崩れる）
 *   - ベタ塗りで、ぼかしやグラデーションは使わない
 *   - 数秒で終える
 * 「控えめ」では画面の上のほう（6 割まで）で消す。
 */

export type ConfettiAmount = "low" | "normal";

interface Piece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  angle: number;
  spin: number;
  sway: number;
  phase: number;
  color: string;
  born: number;
}

const COLORS = ["#ff5a5f", "#ffb400", "#2ec4b6", "#3a86ff", "#ff7ac6", "#8ac926", "#ffffff"];
/** 画面の高さに対して、控えめのときに消し始める位置 */
const LOW_FADE_FROM = 0.4;
const LOW_FADE_TO = 0.6;
const LIFE_SECONDS = 4.5;

export class Confetti {
  private pieces: Piece[] = [];
  private last = 0;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly random: () => number = Math.random,
  ) {
    canvas.hidden = true;
  }

  get active(): boolean {
    return this.pieces.length > 0;
  }

  /** 紙吹雪を降らせる。width・height は画面の大きさ（CSS ピクセル） */
  burst(width: number, height: number, amount: ConfettiAmount, now: number): void {
    const c = this.canvas;
    if (c.width !== width || c.height !== height) {
      c.width = width;
      c.height = height;
    }
    const scale = width / 640;
    const count = amount === "low" ? 32 : 64;
    for (let i = 0; i < count; i++) {
      const r = this.random;
      this.pieces.push({
        x: r() * width,
        // 少しずつ時間をずらして、上から入ってくる
        y: -20 * scale - r() * height * 0.35,
        vx: (r() - 0.5) * 30 * scale,
        vy: (70 + r() * 60) * scale,
        w: (9 + r() * 6) * scale,
        h: (5 + r() * 4) * scale,
        angle: r() * Math.PI,
        spin: (r() - 0.5) * 2.4,
        sway: (12 + r() * 18) * scale,
        phase: r() * Math.PI * 2,
        color: COLORS[Math.floor(r() * COLORS.length)],
        born: now,
      });
    }
    this.amount = amount;
    this.last = now;
    c.hidden = false;
  }

  private amount: ConfettiAmount = "low";

  /** 1 コマ進めて描く。now はミリ秒 */
  step(now: number): void {
    if (this.pieces.length === 0) return;
    const ctx = this.canvas.getContext("2d");
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const { width, height } = this.canvas;
    this.pieces = this.pieces.filter((p) => {
      p.y += p.vy * dt;
      p.x += p.vx * dt;
      p.angle += p.spin * dt;
      return p.y < height + 30 && (now - p.born) / 1000 < LIFE_SECONDS && this.alpha(p, now, height) > 0;
    });
    if (this.pieces.length === 0) {
      this.clear();
      return;
    }
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    for (const p of this.pieces) {
      const t = (now - p.born) / 1000;
      ctx.globalAlpha = this.alpha(p, now, height);
      ctx.fillStyle = p.color;
      ctx.save();
      ctx.translate(p.x + Math.sin(t * 2 + p.phase) * p.sway, p.y);
      ctx.rotate(p.angle);
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  /** 終わりぎわ・控えめのときの下のほうでは、だんだん消す */
  private alpha(p: Piece, now: number, height: number): number {
    const t = (now - p.born) / 1000;
    let a = Math.min(1, (LIFE_SECONDS - t) / 0.8);
    if (this.amount === "low") {
      const y = p.y / height;
      a = Math.min(a, 1 - (y - LOW_FADE_FROM) / (LOW_FADE_TO - LOW_FADE_FROM));
    }
    return Math.max(0, Math.min(1, a));
  }

  clear(): void {
    this.pieces = [];
    this.canvas.getContext("2d")?.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.canvas.hidden = true;
  }
}
