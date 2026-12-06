/**
 * デモ（Web 版で追加）
 *
 * 曲のファイルや番組がなくても、ゲームの流れ（歌詞の表示・採点・ランキング・採点結果）を試せるようにする。
 *   - demoFiles … デモ用の曲一式（歌詞・置換ファイル・音声）をその場で作る。歌詞はこのアプリのために書いたもの
 *   - DemoRun   … ダミーの参加者が、表示された歌詞を少し遅れて打つ（ときどき読みで打つ・打ち間違える・飛ばす）
 * どちらも、ふだんの読み込み（loadLyrics）とコメントの受け取り（Game.receiveComment）を通すので、本物のコードが動く。
 * ニコニコには接続せず、コメントも送らない。
 */
import { ChatSource, type Game, type GameComment } from "./core/game";

/** デモの曲の読み込み元の名前（FileSource.label）。デモの結果かどうかの判定にも使う */
export const DEMO_LABEL = "demo";
export const DEMO_TITLE = "ニコ生タイピングのデモ";
/** 参加者向けのページの見本。結果はサーバーに送らず、このブラウザの localStorage に置く */
export const DEMO_RESULTS_PATH = "/play/r/demo";
export const DEMO_RESULTS_KEY = "namatyping.demo-results";

/** デモの歌詞（[mm:ss:cc] のタイムタグ。単語ごとにタグを付けてワイプ表示する） */
const DEMO_LRC = [
  "[00:02:00]キーボード [00:03:00]たたいて [00:04:00]うたおう[00:05:50]",
  "[00:06:00]画面の [00:07:00]歌詞を [00:08:00]おいかけて[00:09:50]",
  "[00:10:00]Great [00:11:00]Good [00:12:00]点数アップ[00:13:50]",
  "[00:14:00]コメントで [00:15:00]つながる [00:16:00]夜[00:17:50]",
  "[00:18:00]さいごまで [00:19:00]打ちきろう[00:20:50]",
].join("\n");

/** 漢字・英語の読み（置換ファイル。1 行に「置換前,読み」） */
const DEMO_REPL = ["画面,がめん", "歌詞,かし", "点数,てんすう", "夜,よる", "打,う", "Great,ぐれいと", "Good,ぐっど"].join("\n");

/** 曲の長さ（秒）。最後の行のあと、ランキングを出す間も音が鳴るように少し長くする */
const DEMO_SECONDS = 30;

/** デモの曲一式 */
export function demoFiles(): File[] {
  return [
    new File([DEMO_LRC], `${DEMO_TITLE}.lrc`),
    new File([DEMO_REPL], `${DEMO_TITLE}.repl.txt`),
    new File([demoAudio(DEMO_SECONDS)], `${DEMO_TITLE}.wav`, { type: "audio/wav" }),
  ];
}

/** 簡単なメロディーの WAV（モノラル・8 ビット）。0.5 秒ごとに鈴のような音を鳴らす */
export function demoAudio(seconds: number, rate = 16000): ArrayBuffer {
  const n = Math.round(seconds * rate);
  const buf = new ArrayBuffer(44 + n);
  const v = new DataView(buf);
  const text = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + n, true);
  text(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // モノラル
  v.setUint32(24, rate, true);
  v.setUint32(28, rate, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  text(36, "data");
  v.setUint32(40, n, true);

  // ペンタトニック（ド・レ・ミ・ソ・ラ）で 4 小節を繰り返す
  const scale = [523.25, 587.33, 659.25, 783.99, 880.0];
  const melody = [0, 2, 3, 2, 4, 3, 2, 1, 0, 2, 3, 4, 3, 2, 1, 0];
  const bass = [130.81, 130.81, 174.61, 196.0];
  const beat = 0.5;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const k = Math.floor(t / beat);
    const tb = t - k * beat;
    let s = 0;
    // 最後の 2 秒は小さくしていく
    const fade = Math.min(1, Math.max(0, (seconds - t) / 2));
    if (t >= 1) {
      s += 0.35 * Math.exp(-tb * 6) * Math.sin(2 * Math.PI * scale[melody[k % melody.length]] * t);
      const bar = Math.floor(t / (beat * 4));
      const tbar = t - bar * beat * 4;
      s += 0.25 * Math.exp(-tbar * 1.5) * Math.sin(2 * Math.PI * bass[bar % bass.length] * t);
    }
    v.setUint8(44 + i, Math.round(128 + 127 * Math.max(-1, Math.min(1, s * fade))));
  }
  return buf;
}

// ---- ダミーの参加者 ----

export interface DemoBot {
  id: string;
  name: string;
  /** 単語をそのまま打つ（Great）割合 */
  great: number;
  /** 読み（ひらがな）で打つ（Good）割合 */
  good: number;
  /** 打ち間違える割合。残りは打たずに飛ばす */
  miss: number;
  /** 行が出てから打つまでの秒数 */
  delay: number;
}

const BOT_NAMES = [
  "ねこまる", "Typist_K", "しらたま", "あおい", "テンキー職人", "もちもち", "yuki", "通りすがり",
  "かぼちゃ", "ぽてと", "ミント", "R-9", "はやうち", "こたつ", "ひよこ", "nana",
];

/** 参加者を count 人作る。上手な人から順に、だんだん間違いを増やす */
export function demoBots(count: number): DemoBot[] {
  return Array.from({ length: count }, (_, i) => {
    const level = count <= 1 ? 0 : i / (count - 1); // 0 が上手
    const base = BOT_NAMES[i % BOT_NAMES.length];
    const name = i < BOT_NAMES.length ? base : `${base}${Math.floor(i / BOT_NAMES.length) + 1}`;
    return {
      id: `demo-${i + 1}`,
      name,
      great: 0.85 - level * 0.45,
      good: 0.1 + level * 0.15,
      miss: 0.03 + level * 0.15,
      delay: 0.8 + level * 1.6,
    };
  });
}

const TYPO_KANA = "あいうえおかきくけこさしすせそたちつてとなにぬねのまみむめも";

interface Planned {
  at: number;
  bot: DemoBot;
  line: number;
}

/**
 * ダミーの参加者を動かす。曲の位置（秒）で進めるので、早送りしてもずれない。
 * start() で名前を登録し、曲の再生中に tick(位置) を呼ぶ。
 */
export class DemoRun {
  private plan: Planned[] = [];
  private no = 1;
  readonly bots: DemoBot[];

  constructor(
    private readonly game: Game,
    count = 8,
    private readonly random: () => number = Math.random,
  ) {
    this.bots = demoBots(count);
  }

  private send(userId: string, content: string): void {
    const c: GameComment = { no: this.no++, userId, content, source: ChatSource.General };
    this.game.receiveComment(c);
  }

  /** 名前を登録し、だれがいつどの行を打つかを決める（曲の読み込み後、開始前に呼ぶ） */
  start(): void {
    const lyrics = this.game.lyrics;
    if (!lyrics) throw new Error("デモの曲を読み込んでいません");
    for (const b of this.bots) this.send(b.id, `@${b.name}`);
    this.plan = [];
    lyrics.lines.forEach((line, i) => {
      if (line.words.length === 0) return;
      for (const b of this.bots) {
        // ときどき行ごと打ちそびれる
        if (this.random() < 0.05) continue;
        this.plan.push({ at: line.timePosition + lyrics.offset + b.delay + this.random() * 1.2, bot: b, line: i });
      }
    });
    this.plan.sort((a, b) => a.at - b.at);
  }

  /** 最後のコメントを打ち終える曲の位置（秒） */
  get endAt(): number {
    return (this.plan.at(-1)?.at ?? 0) + 1;
  }

  /** 曲の位置 position（秒）までに打つはずのコメントを送る。すべて打ち終えたら true */
  tick(position: number): boolean {
    const lyrics = this.game.lyrics;
    while (this.plan.length > 0 && this.plan[0].at <= position) {
      const p = this.plan.shift()!;
      const line = lyrics?.lines[p.line];
      if (!line) continue;
      const text = line.words
        .map((w, j) => this.typeWord(p.bot, w, line.yomi[j]))
        .filter((t) => t !== "")
        .join(" ");
      if (text !== "") this.send(p.bot.id, text);
    }
    return this.plan.length === 0 && position >= this.endAt;
  }

  /** 1 語を打つ。そのまま・読みで・打ち間違えて・飛ばす（空）のどれか */
  private typeWord(bot: DemoBot, word: string, yomi: string): string {
    const r = this.random();
    // 英語の単語は大文字にそろえてあるので、人が打つように小文字にする
    if (r < bot.great) return /^[A-Z]+$/.test(word) ? word.toLowerCase() : word;
    if (r < bot.great + bot.good) return yomi;
    if (r < bot.great + bot.good + bot.miss) {
      const chars = [...yomi];
      const k = Math.floor(this.random() * chars.length);
      const typo = TYPO_KANA[Math.floor(this.random() * TYPO_KANA.length)];
      chars[k] = typo === chars[k] ? "ん" : typo;
      return chars.join("");
    }
    return "";
  }
}
