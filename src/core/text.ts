/**
 * 歌詞とコメントの文字列処理（Windows 版 ExtensionModule.vb の移植）
 *
 * 採点はこの変換の結果を比べて行うので、挙動を変えないこと。
 */

/** 歌詞・コメントから取り除く記号（MainViewModel.RemoveSymbols） */
const REMOVE_SYMBOLS = /['’.]+/g;

const WIDE_CHARS = "ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺａｂｃｄｅｆｇｈｉｊｋｌｍｎｏｐｑｒｓｔｕｖｗｘｙｚ０１２３４５６７８９";
const HALF_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const ALPHANUMERICS = new Map<string, string>([...WIDE_CHARS].map((c, i) => [c, HALF_CHARS[i]]));

const KATAKANA = "ヲァィゥェォャュョッアイウエオナニヌネノマミムメモヤユヨラリルレロワンカキクケコサシスセソタチツテトハヒフヘホガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポヴヰヱ";
const HIRAGANA = "をぁぃぅぇぉゃゅょっあいうえおなにぬねのまみむめもやゆよらりるれろわんかきくけこさしすせそたちつてとはひふへほがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽゔゐゑ";
const KANA = new Map<string, string>([...KATAKANA].map((c, i) => [c, HIRAGANA[i]]));

/** .NET の Char.IsLetterOrDigit（UTF-16 の 1 単位ごと。サロゲートは文字扱いしない） */
const LETTER_OR_DIGIT = /^[\p{L}\p{Nd}]$/u;
/** .NET の Char.IsWhiteSpace */
const WHITE_SPACE = /^[\s\u0085]$/;

/** 置換表（置換前 → 読み）。置換は配列の順に行う（キーの長い順に並べてある） */
export type ReplacementTable = ReadonlyArray<readonly [string, string]>;

/**
 * 英数字を半角の大文字にそろえ、空白を半角スペースにする。
 * それ以外の記号は removeSymbols が false なら半角スペースに、true なら取り除く。
 */
export function toLyricsWords(text: string, removeSymbols: boolean): string {
  let out = "";
  const s = text.replace(REMOVE_SYMBOLS, "");
  // .NET の文字列と同じく UTF-16 の 1 単位ずつ見る
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (LETTER_OR_DIGIT.test(c)) {
      out += ALPHANUMERICS.get(c) ?? toUpperInvariant(c);
    } else if (WHITE_SPACE.test(c)) {
      out += " ";
    } else if (!removeSymbols) {
      out += " ";
    }
  }
  return out;
}

/** 置換表で置き換えてから、カタカナをひらがなにする */
export function toHiragana(text: string, table?: ReplacementTable): string {
  if (table) {
    for (const [key, value] of table) text = text.split(key).join(value);
  }
  let out = "";
  for (const c of text) out += KANA.get(c) ?? c;
  return out;
}

/** .NET の Char.ToUpperInvariant（1 文字が複数文字になる場合は変えない） */
function toUpperInvariant(c: string): string {
  const u = c.toUpperCase();
  return u.length === c.length ? u : c;
}

// ---- タイムタグ ----

export const TIME_TAG = /\[(\d{2}):(\d{2}):(\d{2})\]/;
export const TIME_TAG_G = /\[(\d{2}):(\d{2}):(\d{2})\]/g;
export const TIME_TAG_LENGTH = "[xx:xx:xx]".length;

/** [mm:ss:cc] を秒にする。タイムタグでなければ 0 */
export function timeTagToSeconds(tag: string): number {
  const m = TIME_TAG.exec(tag);
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 100;
}

export function stripTimeTags(s: string): string {
  return s.replace(TIME_TAG_G, "");
}

/** 空行を除いた行（.NET の StringReader.ReadLine と同じく CR・LF・CRLF で区切る） */
export function linesWithoutBlank(text: string): string[] {
  return text.split(/\r\n|\r|\n/).filter((l) => l !== "");
}

/** .NET の Convert.ToInt32(Double)（偶数丸め） */
export function roundHalfEven(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** 再生時間の表示（TimeSpanToStringConverter：mm:ss。時は表示しない） */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const total = Math.floor(seconds);
  const m = Math.floor(total / 60) % 60;
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
