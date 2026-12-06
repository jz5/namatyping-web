/**
 * 曲の見分けと難易度（Web 版で追加）
 *
 * 同じ曲か：歌詞の中身（タイムタグを除いた採点の単位）を SHA-256 でハッシュして見分ける。
 *   ファイル名やフォルダが違っても、歌詞が同じなら同じ曲として記録をまとめる。
 *   タイムタグや置換ファイル（読み）を直しても、同じ曲のまま。
 *
 * 難易度：参加者が打たなければならない速さ（読みの文字数 ÷ 秒）から、5 段階で決める。
 *   曲全体の平均と、いちばん忙しい 15 秒の速さを半分ずつ合わせる。数字は目安。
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
  /** 1〜5 */
  level: number;
  label: string;
  /** 打つ文字（読み）の数 */
  kana: number;
  /** 平均の速さ（文字/秒） */
  average: number;
  /** いちばん忙しい 15 秒の速さ（文字/秒） */
  peak: number;
}

export const DIFFICULTY_LABELS = ["", "かんたん", "やさしい", "ふつう", "むずかしい", "とてもむずかしい"] as const;
/** 速さ（文字/秒）の区切り。これ以下ならその段階 */
const THRESHOLDS = [1.5, 2.2, 3.0, 4.0];
const WINDOW_SECONDS = 15;

export function difficulty(lyrics: Pick<Lyrics, "lines">): Difficulty | null {
  const lines = lyrics.lines
    .map((l) => ({ time: l.timePosition, kana: l.yomi.reduce((n, y) => n + y.length, 0) }))
    .filter((l) => l.kana > 0)
    .sort((a, b) => a.time - b.time);
  if (lines.length === 0) return null;
  const kana = lines.reduce((n, l) => n + l.kana, 0);
  // 最後の行は、次の行がないので、1 秒に 3 文字（少なくとも 3 秒）で歌い終わるとする
  const last = lines[lines.length - 1];
  const end = last.time + Math.max(3, last.kana / 3);
  const span = Math.max(1, end - lines[0].time);
  const average = kana / span;

  // 15 秒の窓をずらしながら、行の始まりが窓に入る文字数のいちばん多いところ
  let peakKana = 0;
  let j = 0;
  let inWindow = 0;
  for (let i = 0; i < lines.length; i++) {
    while (j < lines.length && lines[j].time < lines[i].time + WINDOW_SECONDS) inWindow += lines[j++].kana;
    peakKana = Math.max(peakKana, inWindow);
    inWindow -= lines[i].kana;
  }
  const peak = peakKana / Math.min(WINDOW_SECONDS, span);

  const speed = (average + peak) / 2;
  let level = 5;
  for (let i = 0; i < THRESHOLDS.length; i++) {
    if (speed <= THRESHOLDS[i]) {
      level = i + 1;
      break;
    }
  }
  return { level, label: DIFFICULTY_LABELS[level], kana, average: round1(average), peak: round1(peak) };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** ★の並び（★★★☆☆） */
export function stars(level: number): string {
  return "★".repeat(level) + "☆".repeat(5 - level);
}
