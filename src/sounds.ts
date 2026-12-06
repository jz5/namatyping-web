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

export { synthesize } from "./synth";
import { synthesize } from "./synth";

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

let worker: Worker | null | undefined;
/** 合成を Worker で行う。Worker が使えなければ、ここで作る */
function synthesizeOffThread(id: SoundId): Promise<{ channels: Float32Array[]; sampleRate: number }> {
  if (worker === undefined) {
    try {
      worker = typeof Worker === "function" ? new Worker(new URL("./synthWorker.ts", import.meta.url), { type: "module" }) : null;
    } catch {
      worker = null;
    }
  }
  const w = worker;
  if (!w) return Promise.resolve(synthesize(id));
  return new Promise((resolve) => {
    const onMessage = (e: MessageEvent<{ id: SoundId; channels: Float32Array[]; sampleRate: number }>) => {
      if (e.data.id !== id) return;
      w.removeEventListener("message", onMessage);
      w.removeEventListener("error", onError);
      resolve(e.data);
    };
    const onError = () => {
      // 壊れた Worker は使わない（次からはここで作る）
      if (worker === w) worker = null;
      w.removeEventListener("message", onMessage);
      resolve(synthesize(id));
    };
    w.addEventListener("message", onMessage);
    w.addEventListener("error", onError, { once: true });
    w.postMessage({ id });
  });
}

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
  /** stop()/stopAll() のたびに増やし、準備中だった play() が後から鳴り出すのを防ぐ */
  private stopGeneration = new Map<SoundId, number>();
  private _volume = 0.6;
  private initPromise: Promise<void> | null = null;

  constructor(private readonly store: SoundStore | null) {}

  /** 保存してある差し替えの名前を読む（起動時） */
  init(): Promise<void> {
    if (!this.store) return Promise.resolve();
    this.initPromise ??= (async () => {
      for (const id of SOUND_IDS) {
        const c = await this.store!.get(id).catch(() => null);
        if (c) this.custom.set(id, c.name);
      }
    })();
    return this.initPromise;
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
      // 合成には少し時間がかかる（歓声で 1 秒ほど。Worker で作るので画面は止まらない）。押してから待たせないよう、先に作っておく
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
    const gen = this.stopGeneration.get(id) ?? 0;
    const ctx = this.unlock();
    const buffer = await this.buffer(id);
    if ((this.stopGeneration.get(id) ?? 0) !== gen) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.gain!);
    src.onended = () => this.playing.delete(src);
    this.playing.set(src, id);
    src.start();
  }

  /** 鳴っている音をすべて止める */
  stopAll(): void {
    for (const id of SOUND_IDS) this.stopGeneration.set(id, (this.stopGeneration.get(id) ?? 0) + 1);
    for (const s of this.playing.keys()) {
      try {
        s.stop();
      } catch {
        // すでに止まっていれば何もしない
      }
    }
    this.playing.clear();
  }

  /** 鳴っている id の音を止める */
  stop(id: SoundId): void {
    this.stopGeneration.set(id, (this.stopGeneration.get(id) ?? 0) + 1);
    for (const [s, sid] of this.playing) {
      if (sid !== id) continue;
      try {
        s.stop();
      } catch {
        // すでに止まっていれば何もしない
      }
      this.playing.delete(s);
    }
  }

  /** 手持ちの音声ファイルに差し替える。読めない形式ならエラー */
  async setCustom(id: SoundId, file: File): Promise<void> {
    const ctx = this.unlock();
    const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
    await this.store?.set(id, { name: file.name, blob: file });
    this.changed(id);
    this.buffers.set(id, buffer);
    this.custom.set(id, file.name);
  }

  /** 合成した音に戻す */
  async clearCustom(id: SoundId): Promise<void> {
    await this.store?.remove(id);
    this.custom.delete(id);
    this.changed(id);
    this.buffers.delete(id);
  }

  private pending = new Map<SoundId, Promise<AudioBuffer>>();
  /** 差し替えるたびに増やす。作っている途中で差し替えたら、作った音は覚えない */
  private generation = new Map<SoundId, number>();

  private changed(id: SoundId): void {
    this.generation.set(id, (this.generation.get(id) ?? 0) + 1);
    this.pending.delete(id);
  }

  private buffer(id: SoundId): Promise<AudioBuffer> {
    const cached = this.buffers.get(id);
    if (cached) return Promise.resolve(cached);
    // 作っている途中なら、それを待つ（同じ音を 2 回作らない）
    let p = this.pending.get(id);
    if (!p) {
      const made: Promise<AudioBuffer> = this.makeBuffer(id).finally(() => {
        if (this.pending.get(id) === made) this.pending.delete(id);
      });
      p = made;
      this.pending.set(id, p);
    }
    return p;
  }

  private async makeBuffer(id: SoundId): Promise<AudioBuffer> {
    const ctx = this.ctx!;
    // 起動直後に鳴らした場合も、差し替えた音の一覧を読み終えてから選ぶ
    if (this.initPromise) await this.initPromise;
    const gen = this.generation.get(id) ?? 0;
    let buffer: AudioBuffer | null = null;
    if (this.custom.has(id) && this.store) {
      const c = await this.store.get(id).catch(() => null);
      if (c) buffer = await ctx.decodeAudioData(await c.blob.arrayBuffer()).catch(() => null);
    }
    if (!buffer) {
      const { channels, sampleRate } = await synthesizeOffThread(id);
      buffer = ctx.createBuffer(channels.length, channels[0].length, sampleRate);
      channels.forEach((ch, i) => buffer!.copyToChannel(ch as Float32Array<ArrayBuffer>, i));
    }
    if ((this.generation.get(id) ?? 0) === gen) this.buffers.set(id, buffer);
    return buffer;
  }
}
