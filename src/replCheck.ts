/**
 * 置換後歌詞のチェック（Web 版で追加）
 *
 * 置換ファイル（.repl.txt）に読みが登録されていないため、置換後の読み（yomi）の中に
 * 漢字が残っている語（置換漏れ候補）を見つけてハイライト・抽出する。
 */
import type { LyricLine } from "./core/lyrics";

/** 置換対象となる漢字（src/replgen.ts と同じ範囲：々〆〇 と CJK 統合漢字） */
const KANJI_TEST = /[\u3005-\u3007\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u{20000}-\u{2ffff}]/u;
const K = "\\u3005-\\u3007\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\u{20000}-\\u{2ffff}";
/** 漢字の塊。「霞ヶ関」「一ヵ月」のように、漢字にはさまれた「ヶ」「ヵ」も塊に含める */
const KANJI_RUNS = () => new RegExp(`[${K}](?:[${K}ヶヵ]*[${K}])?`, "gu");

/** 置換後の読みに漢字が残っているか */
export function hasUnreplacedKanji(yomi: string): boolean {
  return KANJI_TEST.test(yomi);
}

/** 文字列を「通常の文字」と「漢字の塊」の断片に分ける（ハイライト表示用） */
export function splitKanjiSegments(text: string): { text: string; kanji: boolean }[] {
  const out: { text: string; kanji: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(KANJI_RUNS())) {
    const start = m.index ?? 0;
    if (start > last) out.push({ text: text.slice(last, start), kanji: false });
    out.push({ text: m[0], kanji: true });
    last = start + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), kanji: false });
  return out;
}

/** 歌詞全体から、置換後の読みに漢字が残っている語を集める */
export function countUnreplacedWords(lines: Pick<LyricLine, "yomi">[]): number {
  let n = 0;
  for (const line of lines) {
    for (const y of line.yomi) if (hasUnreplacedKanji(y)) n++;
  }
  return n;
}

/**
 * 置換ファイルに追記するためのひな形（「漢字,\r\n」形式、重複なし・出現順）。
 * そのまま .repl.txt に貼り付けて、カンマの後ろにひらがなの読みを書き足せる。
 */
export function missingReplTemplate(lines: Pick<LyricLine, "yomi">[]): string {
  const seen = new Set<string>();
  for (const line of lines) {
    for (const y of line.yomi) {
      for (const m of y.matchAll(KANJI_RUNS())) seen.add(m[0]);
    }
  }
  return [...seen].map((k) => `${k},\r\n`).join("");
}
