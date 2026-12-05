/**
 * 置換ファイル（.repl.txt）の生成（Windows 版 ReplacementWordsGenerator.vb の移植）
 *
 * 歌詞を形態素解析し、漢字・数字で始まる語を「表記,読み（ひらがな）」の行にする。
 * Windows 版は NMeCab（NAIST-jdic）、Web 版は kuromoji.js（IPADIC）を使うので、読みが少し違うことがある。
 * 辞書（約 17MB）は初めて使うときに読み込む。
 */
import { TokenizerBuilder } from "@patdx/kuromoji";

type Tokenizer = Awaited<ReturnType<TokenizerBuilder["build"]>>;
import { toHiragana } from "./core/text";

let tokenizer: Promise<Tokenizer> | null = null;

/**
 * 辞書ファイル（/play/dict/*.dat.gz）を読む。
 * サーバーが Content-Encoding: gzip を付けるとブラウザが展開済みで渡すので、gzip のときだけ展開する。
 */
async function loadArrayBuffer(name: string): Promise<ArrayBuffer> {
  const res = await fetch(new URL(`dict/${name.split("/").pop()}`, location.href));
  if (!res.ok) throw new Error(`辞書 ${name} を読み込めません（HTTP ${res.status}）`);
  const buf = await res.arrayBuffer();
  const head = new Uint8Array(buf, 0, 2);
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

function getTokenizer(): Promise<Tokenizer> {
  tokenizer ??= new TokenizerBuilder({ loader: { loadArrayBuffer } }).build().catch((e: unknown) => {
    tokenizer = null;
    throw e;
  });
  return tokenizer;
}

/** MeCab の文字種のうち、置換の対象にするもの（漢字・数字・漢数字）か。語の最初の文字で決まる */
function isTarget(surface: string): boolean {
  const c = surface.codePointAt(0) ?? 0;
  return (
    (c >= 0x30 && c <= 0x39) || // 数字
    (c >= 0xff10 && c <= 0xff19) || // 全角数字
    (c >= 0x3005 && c <= 0x3007) || // 々〆〇
    (c >= 0x3400 && c <= 0x4dbf) ||
    (c >= 0x4e00 && c <= 0x9fff) ||
    (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0x20000 && c <= 0x2ffff)
  );
}

/** 歌詞（LRC）から置換ファイルの内容を作る */
export async function generateReplacementWords(lyrics: string): Promise<string> {
  // タイムタグと「@」で始まる行（LRC のタグ）を除く
  const text = lyrics.replace(/\[\d{2}:\d{2}:\d{2}\]|^@.*$/gm, "");
  const t = await getTokenizer();
  const words = new Set<string>();
  for (const token of t.tokenize(text)) {
    if (!isTarget(token.surface_form)) continue;
    if (!token.reading || token.reading === "*") continue;
    words.add(`${token.surface_form},${toHiragana(token.reading)}\r\n`);
  }
  return [...words].join("");
}
