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
});
