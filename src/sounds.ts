/**
 * 効果音（Web 版で追加）
 *
 * 歓声・拍手・ドラムロール・ファンファーレを、ブラウザの中で合成して作る（音声ファイルを配らないので、権利の心配がない）。
 * 配信者は、手持ちの音声ファイルに差し替えられる。差し替えた音はブラウザ（IndexedDB）に覚えておく。
 * 音はこのページから鳴る。配信に乗せるには、配信ソフトでブラウザの音を取り込む。
 */

import { run } from "./db";
export const SOUND_IDS = ["cheer", "applause", "drumroll", "fanfare"] as const;
export type SoundId = (typeof SOUND_IDS)[number];
export const SOUND_LABELS: Record<SoundId, string> = {
  cheer: "歓声",
  applause: "拍手",
  drumroll: "ドラムロール",
  fanfare: "ファンファーレ",
};

const RATE = 44100;

/** 決まった順に値を返す乱数（毎回同じ音にする） */
function seeded(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 4294967296;
  };
}

// ---- 合成（サンプルを直接計算する。OfflineAudioContext がない環境でもテストできる） ----

/** 2 次の共振フィルター（帯域通過に近いもの）。f は中心周波数、r は鋭さ（1 未満） */
function resonator(f: number, r: number) {
  const c = 2 * r * Math.cos((2 * Math.PI * f) / RATE);
  const r2 = r * r;
  let y1 = 0;
  let y2 = 0;
  return (x: number) => {
    const y = (1 - r) * x + c * y1 - r2 * y2;
    y2 = y1;
    y1 = y;
    return y;
  };
}

/** 拍手。何十人かが、それぞれの速さで手をたたく */
function applause(seconds = 3.6): Float32Array[] {
  const n = Math.round(seconds * RATE);
  const out = [new Float32Array(n), new Float32Array(n)];
  const r = seeded(7);
  for (let p = 0; p < 34; p++) {
    const pan = r();
    const f = 900 + r() * 1600;
    const interval = 0.17 + r() * 0.1;
    let t = r() * 0.3;
    while (t < seconds - 0.05) {
      // 始めは盛り上がり、終わりは減っていく
      const env = Math.min(1, t / 0.35) * Math.min(1, (seconds - t) / 1.3);
      if (r() < env) {
        const filter = resonator(f * (0.9 + r() * 0.2), 0.9);
        const start = Math.round(t * RATE);
        const len = Math.round(0.03 * RATE);
        const amp = 0.5 + r() * 0.5;
        for (let i = 0; i < len && start + i < n; i++) {
          const s = filter((r() * 2 - 1) * Math.exp(-i / (0.0045 * RATE))) * amp * 3.2;
          out[0][start + i] += s * (1 - pan);
          out[1][start + i] += s * pan;
        }
      }
      t += interval * (0.85 + r() * 0.3);
    }
  }
  return normalize(out, 0.8);
}

/** 歓声（わー）。たくさんの声を「あ」の響き（フォルマント）で鳴らす */
function cheer(seconds = 3.2): Float32Array[] {
  const n = Math.round(seconds * RATE);
  const out = [new Float32Array(n), new Float32Array(n)];
  const r = seeded(11);
  for (let v = 0; v < 26; v++) {
    const pan = r();
    const female = r() < 0.5;
    const base = female ? 280 + r() * 160 : 150 + r() * 90;
    const start = r() * 0.35;
    const end = seconds - r() * 0.7;
    const vib = 4.5 + r() * 2;
    const f1 = resonator(female ? 900 : 750, 0.985);
    const f2 = resonator(female ? 1350 : 1150, 0.985);
    const f3 = resonator(2600, 0.97);
    let phase = 0;
    const amp = 0.4 + r() * 0.6;
    for (let i = Math.round(start * RATE); i < Math.round(end * RATE) && i < n; i++) {
      const t = i / RATE;
      const u = (t - start) / (end - start);
      // 声を上げて、少し下げながら消える
      const glide = 1 + 0.18 * Math.sin(Math.min(1, u * 2.2) * Math.PI * 0.5) - 0.12 * u;
      const f = base * glide * (1 + 0.015 * Math.sin(2 * Math.PI * vib * t));
      phase += f / RATE;
      const saw = 2 * (phase - Math.floor(phase)) - 1;
      const breath = (r() * 2 - 1) * 0.25;
      const src = saw + breath;
      const env = Math.min(1, (t - start) / 0.25) * Math.min(1, (end - t) / 0.9);
      const s = (f1(src) * 1.0 + f2(src) * 0.7 + f3(src) * 0.25) * env * amp;
      out[0][i] += s * (1 - pan);
      out[1][i] += s * pan;
    }
  }
  return normalize(out, 0.75);
}

/** ドラムロール。だんだん大きくして、最後にシンバルで締める */
function drumroll(seconds = 4.2): Float32Array[] {
  const n = Math.round(seconds * RATE);
  const out = [new Float32Array(n), new Float32Array(n)];
  const r = seeded(5);
  const rollEnd = 2.9;
  const snare = (at: number, amp: number) => {
    const start = Math.round(at * RATE);
    const filter = resonator(3200, 0.75);
    const len = Math.round(0.09 * RATE);
    for (let i = 0; i < len && start + i < n; i++) {
      const t = i / RATE;
      const s = (filter(r() * 2 - 1) * 2.2 * Math.exp(-t / 0.035) + Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t / 0.02) * 0.6) * amp;
      out[0][start + i] += s;
      out[1][start + i] += s;
    }
  };
  let t = 0;
  while (t < rollEnd) {
    snare(t, 0.25 + 0.6 * (t / rollEnd));
    t += 1 / 24 + (r() - 0.5) * 0.006;
  }
  // 締め：強いスネアとシンバル
  snare(rollEnd + 0.05, 1.3);
  const crash = Math.round((rollEnd + 0.05) * RATE);
  const hp = resonator(7000, 0.6);
  for (let i = 0; crash + i < n; i++) {
    const tt = i / RATE;
    const s = hp(r() * 2 - 1) * 1.4 * Math.exp(-tt / 0.55);
    out[0][crash + i] += s * 0.9;
    out[1][crash + i] += s;
  }
  return normalize(out, 0.8);
}

/** ファンファーレ。金管のような音で「タタタ・ターン」 */
function fanfare(seconds = 3.4): Float32Array[] {
  const n = Math.round(seconds * RATE);
  const out = [new Float32Array(n), new Float32Array(n)];
  const G4 = 392;
  const C5 = 523.25;
  const E5 = 659.25;
  const G5 = 783.99;
  const notes: [at: number, len: number, freqs: number[]][] = [
    [0, 0.13, [G4, G4 * 1.5]],
    [0.16, 0.13, [G4, G4 * 1.5]],
    [0.32, 0.13, [G4, G4 * 1.5]],
    [0.5, 2.6, [C5, E5, G5, C5 / 2]],
  ];
  for (const [at, len, freqs] of notes) {
    for (const f of freqs) {
      for (const detune of [0.997, 1.003]) {
        let phase = 0;
        let lp = 0;
        const start = Math.round(at * RATE);
        const end = Math.min(n, Math.round((at + len + 0.3) * RATE));
        for (let i = start; i < end; i++) {
          const t = (i - start) / RATE;
          // 吹き始めに明るくなり、伸ばす間は少し落ち着く
          const env = Math.min(1, t / 0.03) * (t < len ? 1 : Math.exp(-(t - len) / 0.08)) * (len > 1 ? 1 - 0.25 * Math.min(1, t / len) : 1);
          const vib = len > 1 ? 1 + 0.004 * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, t / 0.6) : 1;
          phase += (f * detune * vib) / RATE;
          const saw = 2 * (phase - Math.floor(phase)) - 1;
          const cutoff = 0.08 + 0.25 * Math.min(1, t / 0.06) * env;
          lp += cutoff * (saw - lp);
          const s = lp * env * 0.35;
          out[0][i] += s;
          out[1][i] += s;
        }
      }
    }
  }
  return normalize(out, 0.8);
}

function normalize(chs: Float32Array[], peak: number): Float32Array[] {
  let max = 0;
  for (const ch of chs) for (const v of ch) max = Math.max(max, Math.abs(v));
  if (max > 0) for (const ch of chs) for (let i = 0; i < ch.length; i++) ch[i] = (ch[i] / max) * peak;
  return chs;
}

const SYNTHS: Record<SoundId, () => Float32Array[]> = { cheer, applause, drumroll, fanfare };

/** 合成した音（左右 2 チャンネルのサンプル。44.1kHz） */
export function synthesize(id: SoundId): { channels: Float32Array[]; sampleRate: number } {
  return { channels: SYNTHS[id](), sampleRate: RATE };
}

// ---- 差し替えた音の保存（IndexedDB） ----

export interface CustomSound {
  name: string;
  blob: Blob;
}

export interface SoundStore {
  get(id: SoundId): Promise<CustomSound | null>;
  set(id: SoundId, sound: CustomSound): Promise<void>;
  remove(id: SoundId): Promise<void>;
}

export function indexedDbStore(): SoundStore {
  return {
    get: async (id) => (await run<CustomSound | undefined>("sounds", "readonly", (s) => s.get(id))) ?? null,
    set: (id, sound) => run("sounds", "readwrite", (s) => s.put(sound, id)),
    remove: (id) => run("sounds", "readwrite", (s) => s.delete(id)),
  };
}

// ---- 鳴らす ----

function idle(fn: () => void): void {
  if (typeof requestIdleCallback === "function") requestIdleCallback(fn, { timeout: 2000 });
  else setTimeout(fn, 50);
}

export class SoundBoard {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private buffers = new Map<SoundId, AudioBuffer>();
  private custom = new Map<SoundId, string>();
  private playing = new Map<AudioBufferSourceNode, SoundId>();
  private _volume = 0.6;

  constructor(private readonly store: SoundStore | null) {}

  /** 保存してある差し替えの名前を読む（起動時） */
  async init(): Promise<void> {
    if (!this.store) return;
    for (const id of SOUND_IDS) {
      const c = await this.store.get(id).catch(() => null);
      if (c) this.custom.set(id, c.name);
    }
  }

  /** 差し替えた音のファイル名。合成した音なら null */
  customName(id: SoundId): string | null {
    return this.custom.get(id) ?? null;
  }

  set volume(v: number) {
    this._volume = Math.min(1, Math.max(0, v));
    if (this.gain) this.gain.gain.value = this._volume;
  }

  get volume(): number {
    return this._volume;
  }

  /** 音を出す準備。ブラウザは、クリックなどの操作のあとでないと音を出させないので、操作のときに呼ぶ */
  unlock(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this._volume;
      this.gain.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    if (!this.warmed) {
      // 合成には少し時間がかかる（歓声で 0.3 秒ほど）。押してから待たせないよう、手の空いたときに作っておく
      this.warmed = true;
      const ids = [...SOUND_IDS];
      const next = () => {
        const id = ids.shift();
        if (!id) return;
        void this.buffer(id).then(() => idle(next));
      };
      idle(next);
    }
    return this.ctx;
  }

  private warmed = false;

  async play(id: SoundId): Promise<void> {
    const ctx = this.unlock();
    const buffer = await this.buffer(id);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.gain!);
    src.onended = () => this.playing.delete(src);
    this.playing.set(src, id);
    src.start();
  }

  /** 鳴っている音をすべて止める */
  stopAll(): void {
    for (const s of this.playing.keys()) s.stop();
    this.playing.clear();
  }

  /** 鳴っている id の音を止める */
  stop(id: SoundId): void {
    for (const [s, sid] of this.playing) {
      if (sid !== id) continue;
      s.stop();
      this.playing.delete(s);
    }
  }

  /** 手持ちの音声ファイルに差し替える。読めない形式ならエラー */
  async setCustom(id: SoundId, file: File): Promise<void> {
    const ctx = this.unlock();
    const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
    await this.store?.set(id, { name: file.name, blob: file });
    this.buffers.set(id, buffer);
    this.custom.set(id, file.name);
  }

  /** 合成した音に戻す */
  async clearCustom(id: SoundId): Promise<void> {
    await this.store?.remove(id);
    this.custom.delete(id);
    this.buffers.delete(id);
  }

  private async buffer(id: SoundId): Promise<AudioBuffer> {
    const cached = this.buffers.get(id);
    if (cached) return cached;
    const ctx = this.ctx!;
    let buffer: AudioBuffer | null = null;
    if (this.custom.has(id) && this.store) {
      const c = await this.store.get(id).catch(() => null);
      if (c) buffer = await ctx.decodeAudioData(await c.blob.arrayBuffer()).catch(() => null);
    }
    if (!buffer) {
      const { channels, sampleRate } = synthesize(id);
      buffer = ctx.createBuffer(channels.length, channels[0].length, sampleRate);
      channels.forEach((ch, i) => buffer!.copyToChannel(ch as Float32Array<ArrayBuffer>, i));
    }
    this.buffers.set(id, buffer);
    return buffer;
  }
}
