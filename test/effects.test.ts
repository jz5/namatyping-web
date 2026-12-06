// @vitest-environment jsdom
/**
 * 紙吹雪（src/confetti.ts）と効果音（src/sounds.ts）
 */
import { describe, expect, it } from "vitest";
import { Confetti } from "../src/confetti";
import { SOUND_IDS, SoundBoard, synthesize, type CustomSound, type SoundId, type SoundStore } from "../src/sounds";

describe("紙吹雪", () => {
  it("降らせて、数秒で終わり、キャンバスを隠す", () => {
    const canvas = document.createElement("canvas");
    const c = new Confetti(canvas);
    expect(canvas.hidden).toBe(true);
    c.burst(800, 450, "normal", 0);
    expect(c.active).toBe(true);
    expect(canvas.hidden).toBe(false);
    expect([canvas.width, canvas.height]).toEqual([800, 450]);
    for (let t = 0; t <= 6000; t += 50) c.step(t);
    expect(c.active).toBe(false);
    expect(canvas.hidden).toBe(true);
  });

  it("控えめは、画面の上のほうで消えるので早く終わる", () => {
    const run = (amount: "low" | "normal") => {
      const c = new Confetti(document.createElement("canvas"), () => 0.5);
      c.burst(800, 450, amount, 0);
      let t = 0;
      while (c.active && t < 10000) c.step((t += 50));
      return t;
    };
    expect(run("low")).toBeLessThan(run("normal"));
  });
});

describe("効果音", () => {
  it("どの音も、左右 2 チャンネルで、音が割れない大きさに合成する", () => {
    for (const id of SOUND_IDS) {
      const { channels, sampleRate } = synthesize(id);
      expect(channels).toHaveLength(2);
      const seconds = channels[0].length / sampleRate;
      expect(seconds).toBeGreaterThan(2);
      expect(seconds).toBeLessThan(5);
      let peak = 0;
      for (const ch of channels) for (const v of ch) peak = Math.max(peak, Math.abs(v));
      expect(peak).toBeGreaterThan(0.5);
      expect(peak).toBeLessThanOrEqual(1);
    }
  });

  it("差し替えた音の名前を、保存したものから読む", async () => {
    const saved = new Map<SoundId, CustomSound>([["cheer", { name: "わー.mp3", blob: new Blob() }]]);
    const store: SoundStore = {
      get: async (id) => saved.get(id) ?? null,
      set: async (id, s) => void saved.set(id, s),
      remove: async (id) => void saved.delete(id),
    };
    const board = new SoundBoard(store);
    await board.init();
    expect(board.customName("cheer")).toBe("わー.mp3");
    expect(board.customName("applause")).toBeNull();
    await board.clearCustom("cheer");
    expect(board.customName("cheer")).toBeNull();
    expect(saved.has("cheer")).toBe(false);
  });

  it("init() の途中で play() が呼ばれても、差し替えた音の読み込みを待ってから鳴らす", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const decoded = { duration: 1 } as unknown as AudioBuffer;
    const started: AudioBuffer[] = [];
    const fakeCtx = {
      state: "running",
      destination: {},
      createGain: () => ({ gain: { value: 1 }, connect() {} }),
      createBufferSource: () => ({
        buffer: null as AudioBuffer | null,
        connect() {},
        start(this: { buffer: AudioBuffer | null }) {
          if (this.buffer) started.push(this.buffer);
        },
        stop() {},
        onended: null,
      }),
      decodeAudioData: async () => decoded,
      resume: async () => {},
    };
    const origAC = globalThis.AudioContext;
    (globalThis as unknown as { AudioContext: unknown }).AudioContext = function () {
      return fakeCtx;
    };
    try {
      const store: SoundStore = {
        get: async (id) => {
          await gate;
          return id === "cheer" ? { name: "custom.mp3", blob: new Blob(["abc"]) } : null;
        },
        set: async () => {},
        remove: async () => {},
      };
      const board = new SoundBoard(store);
      const initP = board.init();
      const playP = board.play("cheer");
      release();
      await Promise.all([initP, playP]);
      expect(started).toEqual([decoded]);
    } finally {
      globalThis.AudioContext = origAC;
    }
  });

  it("play() が音の読み込みを待っている間に stop() や stopAll() が呼ばれたら、読み込み後に鳴らさない", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const decoded = { duration: 1 } as unknown as AudioBuffer;
    const started: AudioBuffer[] = [];
    const fakeCtx = {
      state: "running",
      destination: {},
      createGain: () => ({ gain: { value: 1 }, connect() {} }),
      createBufferSource: () => ({
        buffer: null as AudioBuffer | null,
        connect() {},
        start(this: { buffer: AudioBuffer | null }) {
          if (this.buffer) started.push(this.buffer);
        },
        stop() {},
        onended: null,
      }),
      decodeAudioData: async () => {
        await gate;
        return decoded;
      },
      resume: async () => {},
    };
    const origAC = globalThis.AudioContext;
    (globalThis as unknown as { AudioContext: unknown }).AudioContext = function () {
      return fakeCtx;
    };
    try {
      const store: SoundStore = {
        get: async (id) => (id === "drumroll" || id === "fanfare" ? { name: `${id}.mp3`, blob: new Blob(["abc"]) } : null),
        set: async () => {},
        remove: async () => {},
      };
      const board = new SoundBoard(store);
      await board.init();
      const p1 = board.play("drumroll");
      board.stop("drumroll");
      const p2 = board.play("fanfare");
      board.stopAll();
      release();
      await Promise.all([p1, p2]);
      expect(started).toEqual([]);
    } finally {
      globalThis.AudioContext = origAC;
    }
  });
});
