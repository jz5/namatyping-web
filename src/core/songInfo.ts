/**
 * 曲の見分けと難易度（Web 版で追加）
 *
 * 同じ曲か：歌詞の中身（タイムタグを除いた採点の単位）を SHA-256 でハッシュして見分ける。
 *   ファイル名やフォルダが違っても、歌詞が同じなら同じ曲として記録をまとめる。
 *   タイムタグや置換ファイル（読み）を直しても、同じ曲のまま。
 *
 * 難易度：参加者に要る打つ速さ（読みの文字数 ÷ 秒）から、10 段階で決める。数字は目安。
 *   出た行は、画面から消えるまで打てる（採点は、前の行にさかのぼっても受け付ける）。
 *   そのため、速いところで遅れても、間奏のあいだに追いつける。これを考えに入れ、
 *   「一定の速さで順に打って、どの行も画面から消える前に打ち終えられる、いちばん遅い速さ」を要る速さとする。
 *   行は、新しい行が 3 行（画面に出る行の数の既定）出ると消えるとする。最後の 3 行は、最後の行が出てから
 *   END_SECONDS 秒のうちに打ち終えるとする（曲を終えるまでは打てるが、そこは配信者次第なので決め打ち）。
 *   行が出る時刻はゲームと同じく、ファイルの順に、それまでの行のタイムタグのいちばん遅い時刻とする
 *   （タイムタグが前後していても、行は順に出る）。同じ時刻に何行も出るなどで、画面にいる時間が
 *   MIN_VISIBLE_SECONDS 秒に満たない行は、打てないので数えない（曲の頭のクレジットの行など）。
 */
import type { Lyrics } from "./lyrics";

/** 曲を見分けるキー（16 進数 32 文字） */
export async function songKey(lyrics: Pick<Lyrics, "lines">): Promise<string> {
  const text = lyrics.lines
    .map((l) => l.words.join(" "))
    .filter((s) => s !== "")
    .join("\n");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(hash)]
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export interface Difficulty {
  /** 1〜LEVEL_MAX */
  level: number;
  /** かんたん〜とてもむずかしい（6 以上も「とてもむずかしい」） */
  label: string;
  /** 打つ文字（読み）の数 */
  kana: number;
  /** 要る速さ（文字/秒。小数 1 桁） */
  speed: number;
}

/**
 * 難易度のいちばん上。ふだんは 5 段階（★5 つの枠）で見せ、とても速い曲だけが枠を超えて ★6〜10 になる。
 * 1〜5 の意味は、5 段階だったころ（2026 年 12 月まで）とほぼ同じ
 */
export const LEVEL_MAX = 10;
/** ★の枠の数 */
export const STAR_FRAME = 5;
export const DIFFICULTY_LABELS = ["", "かんたん", "やさしい", "ふつう", "むずかしい", "とてもむずかしい"] as const;
/** 要る速さ（文字/秒）の区切り。これ以下ならその段階。超えれば LEVEL_MAX */
const THRESHOLDS = [1.2, 1.8, 2.4, 3.2, 4.0, 5.0, 6.0, 7.0, 8.5];
/** 画面に出る歌詞の行の数（設定の既定）。新しい行がこれだけ出ると、古い行は消える */
const VISIBLE_LINES = 3;
/** 最後の行が出てから、打ち終えるまでの時間（秒） */
const END_SECONDS = 8;
/** 画面にこれより短くしか出ない行は、打てないとみなして数えない（秒） */
const MIN_VISIBLE_SECONDS = 1;

export function difficulty(lyrics: Pick<Lyrics, "lines">): Difficulty | null {
  // 行が出る時刻（ファイルの順に、それまでのいちばん遅い時刻）。
  // 空の行も、出ると前の行を押し出すので、消える時刻は空の行を含めて数える
  let shown = -Infinity;
  const all = lyrics.lines.map((l) => {
    shown = Math.max(shown, l.timePosition);
    return { time: shown, kana: l.yomi.reduce((n, y) => n + y.length, 0) };
  });
  const end = shown + END_SECONDS;
  const withKana = all
    .map((l, i) => ({ ...l, deadline: i + VISIBLE_LINES < all.length ? all[i + VISIBLE_LINES].time : end }))
    .filter((l) => l.kana > 0);
  const typed = withKana.filter((l) => l.deadline - l.time >= MIN_VISIBLE_SECONDS);
  if (typed.length === 0) return null;
  const kana = withKana.reduce((n, l) => n + l.kana, 0);

  // 速さ v で、行が出たら（前の行を打ち終えていれば）すぐ打ち始め、順に打つ。どの行も消える前に打ち終えられるか
  const inTime = (v: number) => {
    let done = -Infinity;
    for (const l of typed) {
      done = Math.max(done, l.time) + l.kana / v;
      if (done > l.deadline + 1e-9) return false;
    }
    return true;
  };
  // 間に合う速さのいちばん遅いところを二分探索で探す（速いほど間に合うので、境目は 1 つ）
  let lo = 0;
  let hi = 100;
  for (let n = 0; n < 40; n++) {
    const mid = (lo + hi) / 2;
    if (inTime(mid)) hi = mid;
    else lo = mid;
  }
  const speed = round1(hi);
  const index = THRESHOLDS.findIndex((x) => speed <= x);
  const level = index === -1 ? LEVEL_MAX : index + 1;
  return { level, label: DIFFICULTY_LABELS[Math.min(level, STAR_FRAME)], kana, speed };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** ★の並びを、5 つの枠の中と、枠を超えたぶんに分ける（7 なら「★★★★★」と「★★」） */
export function starParts(level: number): { frame: string; over: string } {
  const inFrame = Math.min(level, STAR_FRAME);
  return { frame: "★".repeat(inFrame) + "☆".repeat(STAR_FRAME - inFrame), over: "★".repeat(Math.max(0, level - STAR_FRAME)) };
}

/** ★の並び。5 までは枠つき（★★★☆☆）、6 からは枠を超えて並べる（★★★★★★★） */
export function stars(level: number): string {
  const { frame, over } = starParts(level);
  return frame + over;
}
