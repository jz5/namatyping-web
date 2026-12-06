/**
 * 効果音の合成（Web 版で追加。src/sounds.ts から使う）
 *
 * 歓声・拍手・ドラムロール・ファンファーレを、サンプルを直接計算して作る。
 * 歓声は 1 秒近くかかるので、ブラウザでは Worker（src/synthWorker.ts）で作る。
 */
import type { SoundId } from "./sounds";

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
//
// 本物らしく聞こえるように、次のことをしている。
//   - 声は、声帯の振動（パルス）と息の音を、口の響き（フォルマント）のフィルターに通す。音程と大きさを 1 周期ごとに少し揺らす
//   - 拍手は、何十人もの手の音を、人ごとに違う響きで重ねる
//   - 金管は、大きく吹くほど明るくなる音色（フィルターの開き）と、吹き始めの音程のずり上がりをまねる
//   - 最後に、部屋の響き（残響）を足す

type Channels = [Float32Array, Float32Array];

function stereo(seconds: number): Channels {
  const n = Math.round(seconds * RATE);
  return [new Float32Array(n), new Float32Array(n)];
}

/** 双二次フィルター（RBJ）。帯域通過（ピークの大きさ 1）・低域通過・高域通過。set で周波数を変えられる */
function biquad(kind: "bp" | "lp" | "hp", f: number, q: number) {
  let b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const set = (freq: number, qq = q) => {
    const w = (2 * Math.PI * Math.min(freq, RATE * 0.45)) / RATE;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * qq);
    const a0 = 1 + alpha;
    if (kind === "bp") [b0, b1, b2] = [alpha / a0, 0, -alpha / a0];
    else if (kind === "lp") [b0, b1, b2] = [(1 - cos) / 2 / a0, (1 - cos) / a0, (1 - cos) / 2 / a0];
    else [b0, b1, b2] = [(1 + cos) / 2 / a0, -(1 + cos) / a0, (1 + cos) / 2 / a0];
    a1 = (-2 * cos) / a0;
    a2 = (1 - alpha) / a0;
  };
  set(f);
  const run = (x: number) => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
  return Object.assign(run, { set });
}

/** 状態変数フィルター（低域通過）。周波数を 1 サンプルごとに変えても安定している */
function svf(q = 0.8) {
  let ic1 = 0;
  let ic2 = 0;
  const k = 1 / q;
  return (x: number, cutoff: number) => {
    const g = Math.tan((Math.PI * Math.min(cutoff, RATE * 0.45)) / RATE);
    const a1 = 1 / (1 + g * (g + k));
    const a2 = g * a1;
    const a3 = g * a2;
    const v3 = x - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    return v2;
  };
}

/** 折り返しの少ないのこぎり波（polyBLEP）。phase は 0〜1、dt は 1 サンプルで進む量 */
function saw(phase: number, dt: number): number {
  let v = 2 * phase - 1;
  if (phase < dt) {
    const t = phase / dt;
    v -= t + t - t * t - 1;
  } else if (phase > 1 - dt) {
    const t = (phase - 1) / dt;
    v -= t * t + t + t + 1;
  }
  return v;
}

/** 部屋の響き（Schroeder の残響）。mix は響きの量、size は部屋の大きさ（1 が標準） */
function reverb(chs: Channels, mix: number, size = 1, feedback = 0.8): Channels {
  const combMs = [29.7, 37.1, 41.1, 43.7];
  const apMs = [5.0, 1.7];
  return chs.map((input, c) => {
    const n = input.length;
    const wet = new Float32Array(n);
    const spread = c === 0 ? 0 : 1.3;
    const damp = biquad("lp", 5500, 0.7);
    const pre = Float32Array.from(input, (v) => damp(v));
    for (const ms of combMs) {
      const d = Math.round(((ms + spread) * size * RATE) / 1000);
      const buf = new Float32Array(d);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const y = buf[i % d];
        lp = y * 0.7 + lp * 0.3; // 高い音ほど早く消える
        buf[i % d] = pre[i] + lp * feedback;
        wet[i] += y / combMs.length;
      }
    }
    for (const ms of apMs) {
      const d = Math.round(((ms + spread * 0.3) * RATE) / 1000);
      const buf = new Float32Array(d);
      for (let i = 0; i < n; i++) {
        const b = buf[i % d];
        const x = wet[i];
        const y = -0.7 * x + b;
        buf[i % d] = x + 0.7 * y;
        wet[i] = y;
      }
    }
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = input[i] * (1 - mix * 0.5) + wet[i] * mix * 2.2;
    return out;
  }) as Channels;
}

function addPanned(out: Channels, i: number, s: number, pan: number): void {
  if (i < 0 || i >= out[0].length) return;
  // パン（0 が左、1 が右）。真ん中で小さくならないよう、余弦で分ける
  out[0][i] += s * Math.cos((pan * Math.PI) / 2);
  out[1][i] += s * Math.sin((pan * Math.PI) / 2);
}

/** 1 回の手拍子。手のひらの空洞の響き（f）と、皮膚の当たる高い音 */
function clap(out: Channels, at: number, amp: number, pan: number, f: number, r: () => number): void {
  const start = Math.round(at * RATE);
  const body = biquad("bp", f, 1.6 + r() * 1.2);
  const crack = biquad("hp", 2500, 0.7);
  const decay = (0.006 + r() * 0.007) * RATE;
  const len = Math.round(decay * 7);
  for (let i = 0; i < len; i++) {
    const env = Math.min(1, i / (0.0006 * RATE)) * Math.exp(-i / decay);
    const x = (r() * 2 - 1) * env;
    addPanned(out, start + i, (body(x) * 2.4 + crack(x) * 0.5) * amp, pan);
  }
}

/** 拍手。70 人ほどが、それぞれの速さ・手の形・場所でたたく */
function applause(seconds = 3.8): Float32Array[] {
  const out = stereo(seconds);
  const r = seeded(7);
  for (let p = 0; p < 72; p++) {
    const pan = 0.1 + r() * 0.8;
    const f = 800 + r() * 1700; // 手の形（すぼめると低く、平らだと高い）
    const near = 0.25 + r() * r() * 0.9; // 近い人ほど大きい
    const interval = 0.2 + r() * 0.13;
    const stop = seconds - 0.2 - r() * r() * 1.8; // やめる時刻は人によって違う
    let t = r() * 0.35;
    while (t < stop) {
      const swell = Math.min(1, t / 0.4);
      const fade = Math.min(1, (stop - t) / 0.5);
      clap(out, t, near * swell * fade * (0.7 + r() * 0.3), pan, f * (0.95 + r() * 0.1), r);
      t += interval * (0.9 + r() * 0.2);
    }
  }
  return normalize(reverb(out, 0.22, 1.1), 0.8);
}

/** 母音のフォルマント（Hz）。F1・F2・F3 */
const VOWELS = {
  a: [800, 1250, 2650],
  o: [520, 880, 2500],
  e: [560, 1850, 2600],
  u: [340, 1100, 2400],
} as const;

/**
 * 1 人の「わーっ」という声。
 * 「う」から「あ（または お・え）」へ口を開きながら、声を張り上げて、少し下げながら消える。
 */
function shout(out: Channels, r: () => number, o: { start: number; length: number; f0: number; vowel: keyof typeof VOWELS; female: boolean; amp: number; pan: number }): void {
  const scale = o.female ? 1.17 : 1;
  const target = VOWELS[o.vowel].map((f) => f * scale * (0.95 + r() * 0.1));
  const from = VOWELS.u.map((f) => f * scale);
  const bw = [90, 110, 160];
  const filters = target.map((f, k) => biquad("bp", f, f / bw[k]));
  const gains = [1, 0.6, 0.28];
  const start = Math.round(o.start * RATE);
  const n = Math.round(o.length * RATE);
  const vib = 4.5 + r() * 2;
  let phase = r();
  let jitter = 0;
  let shimmer = 1;
  let prevG = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const u = t / o.length;
    // 口の形：はじめの 0.12 秒で「う」→ 母音
    if (i % 64 === 0 && t < 0.13) {
      const m = Math.min(1, t / 0.12);
      filters.forEach((f, k) => f.set(from[k] + (target[k] - from[k]) * m, (from[k] + (target[k] - from[k]) * m) / bw[k]));
    }
    // 音程：張り上げて（0.25 秒で 1.18 倍）、だんだん下げる
    const rise = 0.85 + 0.33 * Math.sin(Math.min(1, t / 0.25) * Math.PI * 0.5) - 0.15 * u;
    const f0 = o.f0 * rise * (1 + 0.012 * Math.sin(2 * Math.PI * vib * t) * Math.min(1, t / 0.4)) * (1 + jitter);
    phase += f0 / RATE;
    if (phase >= 1) {
      phase -= 1;
      jitter = (r() - 0.5) * 0.03;
      shimmer = 1 + (r() - 0.5) * 0.25;
    }
    // 声帯：開いている間だけ流れるパルス。差をとって、口から出る音の向きにする
    const open = 0.55;
    const g = phase < open ? 0.5 * (1 - Math.cos((2 * Math.PI * phase) / open)) : 0;
    const voiced = (g - prevG) * 9 * shimmer;
    prevG = g;
    // 叫び声は息の音が多い。声帯が開いているときに強くなる
    const breath = (r() * 2 - 1) * (0.18 + 0.5 * g);
    const src = voiced + breath;
    let s = 0;
    for (let k = 0; k < 3; k++) s += filters[k](src) * gains[k];
    const env = Math.min(1, t / 0.07) * Math.min(1, (o.length - t) / (o.length * 0.45)) * (1 + 0.15 * Math.sin(Math.PI * Math.min(1, u * 1.5)));
    addPanned(out, start + i, s * env * o.amp, o.pan);
  }
}

/** 口笛（指笛）。ヒューッと上がって、少し下がる */
function whistle(out: Channels, r: () => number, at: number, length: number, pan: number, amp: number): void {
  const start = Math.round(at * RATE);
  const n = Math.round(length * RATE);
  const lo = 1500 + r() * 400;
  const hi = lo * (1.5 + r() * 0.2);
  const air = biquad("bp", lo, 8);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const u = t / length;
    const f = u < 0.55 ? lo + (hi - lo) * Math.sin((u / 0.55) * Math.PI * 0.5) : hi - (hi - lo) * 0.35 * ((u - 0.55) / 0.45);
    phase += f / RATE;
    if (i % 64 === 0) air.set(f, 8);
    const env = Math.min(1, t / 0.05) * Math.min(1, (length - t) / 0.12);
    const s = Math.sin(2 * Math.PI * phase) * 0.8 + air(r() * 2 - 1) * 0.6;
    addPanned(out, start + i, s * env * amp, pan);
  }
}

/** 歓声（わーっ）。大勢の叫び声に、ざわめき・口笛・拍手を少し混ぜ、会場の響きを足す */
function cheer(seconds = 3.4): Float32Array[] {
  const out = stereo(seconds);
  const r = seeded(11);
  const vowels: (keyof typeof VOWELS)[] = ["a", "a", "a", "o", "o", "e"];
  for (let v = 0; v < 34; v++) {
    const female = r() < 0.5;
    // 叫ぶときは、ふだんより高い声になる
    const f0 = female ? 330 + r() * 170 : 170 + r() * 110;
    const late = r() < 0.25; // 少し遅れて加わる人
    const start = late ? 0.3 + r() * 0.8 : r() * 0.25;
    const length = Math.min(seconds - start - 0.05, 1.6 + r() * 1.5);
    shout(out, r, { start, length, f0, vowel: vowels[Math.floor(r() * vowels.length)], female, amp: 0.35 + r() * 0.65, pan: 0.05 + r() * 0.9 });
  }
  // ざわめき：遠くの大勢の声を、息の音のかたまりとしてまねる
  const murmur1 = biquad("bp", 700, 1.6);
  const murmur2 = biquad("bp", 1600, 2.2);
  const lfoPhase = [r(), r()];
  for (let i = 0; i < out[0].length; i++) {
    const t = i / RATE;
    const env = Math.min(1, t / 0.3) * Math.min(1, (seconds - t) / 1.4);
    const am = 0.75 + 0.25 * Math.sin(2 * Math.PI * (5.3 * t + lfoPhase[0])) * Math.sin(2 * Math.PI * (2.1 * t + lfoPhase[1]));
    const x = r() * 2 - 1;
    const s = (murmur1(x) + murmur2(x) * 0.4) * env * am * 0.5;
    out[0][i] += s;
    out[1][i] += s * 0.95;
  }
  whistle(out, r, 0.45, 0.7, 0.25, 0.22);
  whistle(out, r, 1.25, 0.6, 0.8, 0.16);
  for (let k = 0; k < 18; k++) {
    let t = 0.15 + r() * 0.3;
    const pan = r();
    const f = 900 + r() * 1400;
    while (t < seconds - 0.6) {
      clap(out, t, 0.05 + r() * 0.05, pan, f, r);
      t += 0.22 + r() * 0.08;
    }
  }
  // 人の声より高いシャーという音は抑える
  for (const ch of out) {
    const lp = biquad("lp", 6000, 0.7);
    for (let i = 0; i < ch.length; i++) ch[i] = lp(ch[i]);
  }
  return normalize(reverb(out, 0.3, 1.4, 0.83), 0.78);
}

/** スネアの 1 打。皮の音（音程が少し下がる）と、響き線のジャーという音 */
function snareHit(out: Channels, at: number, amp: number, r: () => number, pan = 0.5): void {
  const start = Math.round(at * RATE);
  const wires = biquad("bp", 4200 + r() * 600, 0.8);
  const wiresHp = biquad("hp", 1800, 0.7);
  const decay = (0.05 + 0.05 * Math.min(1, amp)) * RATE;
  const len = Math.round(decay * 6);
  let ph1 = 0;
  let ph2 = 0;
  for (let i = 0; i < len; i++) {
    const t = i / RATE;
    const pitch = 1 + 0.25 * Math.exp(-t / 0.012);
    ph1 += (185 * pitch) / RATE;
    ph2 += (330 * pitch) / RATE;
    const head = (Math.sin(2 * Math.PI * ph1) + 0.5 * Math.sin(2 * Math.PI * ph2)) * Math.exp(-t / 0.03);
    const noise = wiresHp(wires(r() * 2 - 1)) * Math.exp(-i / decay) * 2.6;
    const stick = i < 0.002 * RATE ? (r() * 2 - 1) * 0.8 : 0;
    addPanned(out, start + i, (head * 0.55 + noise + stick) * amp, pan);
  }
}

/** シンバル。金属の高い倍音と、ゆっくり消えるシャーという音 */
function crashCymbal(out: Channels, at: number, amp: number, length: number, r: () => number): void {
  const start = Math.round(at * RATE);
  const n = Math.round(length * RATE);
  const ratios = [1, 1.483, 1.932, 2.546, 2.63, 3.897];
  const phases = ratios.map(() => r());
  const base = 340;
  const band = [biquad("bp", 7500, 0.6), biquad("bp", 7700, 0.6)];
  const hp = [biquad("hp", 3200, 0.7), biquad("hp", 3300, 0.7)];
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let metal = 0;
    for (let k = 0; k < ratios.length; k++) {
      phases[k] += (base * ratios[k]) / RATE;
      metal += phases[k] % 1 < 0.5 ? 1 : -1;
    }
    const env = Math.min(1, t / 0.002) * (0.65 * Math.exp(-t / (length * 0.35)) + 0.35 * Math.exp(-t / 0.12));
    for (let c = 0; c < 2; c++) {
      const x = metal * 0.18 + (r() * 2 - 1);
      out[c][start + i] = (out[c][start + i] ?? 0) + hp[c](band[c](x)) * env * amp * 2.2;
    }
  }
}

/** 大太鼓（ドン） */
function bassDrum(out: Channels, at: number, amp: number): void {
  const start = Math.round(at * RATE);
  const n = Math.round(0.6 * RATE);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    ph += (48 + 70 * Math.exp(-t / 0.04)) / RATE;
    addPanned(out, start + i, Math.sin(2 * Math.PI * ph) * Math.exp(-t / 0.22) * amp, 0.5);
  }
}

/** ドラムロール。左右の手で細かく打ちながら大きくして、最後にシンバルと大太鼓で締める */
function drumroll(seconds = 4.6): Float32Array[] {
  const out = stereo(seconds);
  const r = seeded(5);
  const rollEnd = 3.0;
  let t = 0;
  let hand = 0;
  while (t < rollEnd) {
    const u = t / rollEnd;
    const amp = (0.12 + 0.88 * u ** 1.7) * (hand % 2 === 0 ? 1 : 0.85) * (0.92 + r() * 0.16);
    snareHit(out, t, amp, r, 0.45 + (hand % 2) * 0.1);
    hand++;
    // 打つ間隔：だんだん細かく（1 秒に 22 打 → 28 打）
    t += 1 / (22 + 6 * u) + (r() - 0.5) * 0.004;
  }
  const hit = rollEnd + 0.06;
  snareHit(out, hit, 1.6, r);
  bassDrum(out, hit, 1.3);
  crashCymbal(out, hit, 0.9, seconds - hit, r);
  return normalize(reverb(out, 0.2, 1.2), 0.8);
}

/** 金管の 1 音。吹き始めに音程が少しずり上がり、大きく吹くほど音が明るくなる */
function brass(out: Channels, r: () => number, o: { at: number; length: number; freq: number; amp: number; pan: number; bright: number }): void {
  for (const detune of [-0.003, 0.0035]) {
    const start = Math.round((o.at + r() * 0.008) * RATE);
    const n = Math.round((o.length + 0.25) * RATE);
    const lp = svf(0.9);
    let phase = r();
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const long = o.length > 0.6;
      // 大きさ：立ち上がりで少し強く（ブワッ）、伸ばす音はふくらませ、終わりはすっと消す
      const attack = Math.min(1, t / 0.025) * (1 + 0.25 * Math.exp(-((t - 0.04) ** 2) / 0.0008));
      const body = long ? 0.85 + 0.15 * Math.min(1, t / o.length) : 1;
      const release = t < o.length ? 1 : Math.exp(-(t - o.length) / 0.07);
      const env = attack * body * release;
      const scoop = 1 - 0.025 * Math.exp(-t / 0.03);
      const vib = long ? 1 + 0.005 * Math.sin(2 * Math.PI * 5.4 * t) * Math.min(1, Math.max(0, (t - 0.35) / 0.4)) : 1;
      const f = o.freq * (1 + detune) * scoop * vib;
      const dt = f / RATE;
      phase += dt;
      if (phase >= 1) phase -= 1;
      const cutoff = f * (1.2 + o.bright * 7 * env ** 1.6);
      const s = lp(saw(phase, dt), cutoff) * env * o.amp;
      addPanned(out, start + i, s, o.pan + detune * 20);
    }
  }
}

/** ティンパニ（ドーン）。少し音程の下がる低い音 */
function timpani(out: Channels, at: number, freq: number, amp: number): void {
  const start = Math.round(at * RATE);
  const n = Math.round(1.6 * RATE);
  const ratios = [1, 1.5, 1.98];
  const phases = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const bend = 1 + 0.04 * Math.exp(-t / 0.05);
    let s = 0;
    ratios.forEach((k, j) => {
      phases[j] += (freq * k * bend) / RATE;
      s += Math.sin(2 * Math.PI * phases[j]) * Math.exp(-t / (0.6 / (j + 1))) / (j + 1);
    });
    addPanned(out, start + i, s * amp * Math.min(1, t / 0.003), 0.5);
  }
}

/** ファンファーレ。トランペット 2 本とトロンボーンで「タタタ・ターン」、最後の和音にティンパニとシンバル */
function fanfare(seconds = 3.6): Float32Array[] {
  const out = stereo(seconds);
  const r = seeded(3);
  const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
  const step = 0.15;
  // [開始の拍, 長さ（拍）, トランペット 1, トランペット 2, トロンボーン]
  const score: [number, number, number, number, number][] = [
    [0, 0.8, 67, 64, 48], // ソ
    [1, 0.8, 67, 64, 48],
    [2, 0.8, 67, 64, 48],
    [3, 15, 72, 67, 48], // ド（伸ばす）
  ];
  for (const [beat, len, t1, t2, tb] of score) {
    const at = beat * step;
    const length = len * step;
    brass(out, r, { at, length, freq: hz(t1), amp: 0.32, pan: 0.35, bright: 1 });
    brass(out, r, { at, length, freq: hz(t2), amp: 0.26, pan: 0.65, bright: 0.85 });
    brass(out, r, { at, length, freq: hz(tb), amp: 0.3, pan: 0.5, bright: 0.6 });
    if (len > 4) brass(out, r, { at: at + 0.02, length, freq: hz(76), amp: 0.2, pan: 0.5, bright: 0.8 }); // ミ（和音を厚く）
  }
  const hit = 3 * step;
  timpani(out, hit, hz(36), 0.6);
  crashCymbal(out, hit, 0.15, seconds - hit, r);
  return normalize(reverb(out, 0.28, 1.3, 0.82), 0.8);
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

