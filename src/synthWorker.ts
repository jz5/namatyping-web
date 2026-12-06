/**
 * 効果音の合成を、画面を止めずに別のスレッドで行う（Web 版で追加。src/sounds.ts から使う）
 */
import type { SoundId } from "./sounds";
import { synthesize } from "./synth";

self.onmessage = (e: MessageEvent<{ id: SoundId }>) => {
  const { channels, sampleRate } = synthesize(e.data.id);
  (self as unknown as Worker).postMessage({ id: e.data.id, channels, sampleRate }, channels.map((c) => c.buffer as ArrayBuffer));
};
