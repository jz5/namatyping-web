/**
 * 歌詞データの読み込み（Windows 版 Model/Lyrics.vb の移植）
 *
 * 読み込み方は 2 通り。
 *   - XML（Atom。ntype 名前空間）… 歌詞・置換ファイル・音声・動画・画像を link で指定する
 *   - LRC … 同じ名前の .repl.txt（.rep.txt）・音声・動画・画像を同じフォルダから探す
 * 置換ファイル・歌詞・音声か動画の 3 つがそろわないと読み込めない。
 */
import { baseNameOf, extensionOf, isSupportedEncoding, readText, readXml, type FileSource } from "./files";
import {
  linesWithoutBlank,
  stripTimeTags,
  timeTagToSeconds,
  TIME_TAG_G,
  TIME_TAG_LENGTH,
  toHiragana,
  toLyricsWords,
  type ReplacementTable,
} from "./text";

export const VIDEO_EXTENSIONS = [
  ".3g2", ".3gp", ".3gp2", ".asf", ".avi", ".flv", ".ivf", ".m4v", ".mov", ".mp4", ".mp4v", ".mpeg", ".mpg", ".ogv", ".ogx", ".webm", ".wm", ".wmv",
];
export const AUDIO_EXTENSIONS = [
  ".aac", ".aif", ".aifc", ".aiff", ".au", ".m4a", ".mid", ".midi", ".mp2", ".mp3", ".mpa", ".oga", ".ogg", ".rmi", ".snd", ".spx", ".wav", ".wma",
  ".flac", ".opus",
];
export const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".bmp", ".gif", ".webp"];

export interface LyricLine {
  /** タイムタグ付きの行（ワイプ表示に使う） */
  textWithTimeTag: string;
  /** 行の最初のタイムタグ（秒） */
  timePosition: number;
  /** タイムタグを除いた行 */
  text: string;
  /** 採点の単位。英数字は半角大文字 */
  words: string[];
  /** words の読み（ひらがな） */
  yomi: string[];
}

export interface Lyrics {
  title: string;
  /** 歌詞の表示を遅らせる秒数 */
  offset: number;
  /** 再生速度（0〜5） */
  speed: number;
  wipeEnabled: boolean;
  lines: LyricLine[];
  replacementWords: ReplacementTable;

  lyricsFile: string;
  replacementWordsFile: string;
  soundFile?: string;
  videoFile?: string;
  imageFile?: string;
  /** XML で指定された文字コード（なければ自動判定） */
  encoding?: string;
  source: FileSource;
}

export interface LoadResult {
  lyrics: Lyrics | null;
  /** 読み込めなかった理由、または読み込めたときの警告（タイムタグの誤りなど） */
  message?: string;
}

/** 選んだファイル（.xml または .lrc）から歌詞データを読み込む */
export async function loadLyrics(source: FileSource, fileName: string): Promise<LoadResult> {
  const ext = extensionOf(fileName);
  if (ext === ".xml") return loadFromXml(source, fileName);
  if (ext === ".lrc") return loadFromLrc(source, fileName);
  return { lyrics: null, message: "XML または LRC ファイルを選んでください" };
}

/** フォルダの中から読み込み候補（.xml と .lrc）を選ぶ。XML で参照されている .lrc は除く */
export async function findCandidates(source: FileSource): Promise<string[]> {
  const names = source.names();
  const xmls = names.filter((n) => extensionOf(n) === ".xml");
  const referenced = new Set<string>();
  for (const x of xmls) {
    const f = await source.get(x);
    if (!f) continue;
    const doc = parseXml(await readXml(f));
    for (const link of doc ? elements(doc, "link") : []) {
      if (link.getAttribute("rel") === "alternate") referenced.add((link.getAttribute("href") ?? "").toLowerCase());
    }
  }
  const lrcs = names.filter((n) => extensionOf(n) === ".lrc" && !referenced.has(n.toLowerCase()));
  return [...xmls, ...lrcs].sort((a, b) => a.localeCompare(b, "ja"));
}

const ATOM = "http://www.w3.org/2005/Atom";
const NTYPE = "http://namaalert.jp/namatyping";

function parseXml(text: string): Document | null {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  return doc.getElementsByTagName("parsererror").length > 0 ? null : doc;
}

function elements(parent: Document | Element, name: string, ns = ATOM): Element[] {
  return [...parent.getElementsByTagNameNS(ns, name)];
}

function childText(parent: Element, name: string, ns: string): string | null {
  const e = [...parent.children].find((c) => c.namespaceURI === ns && c.localName === name);
  return e ? (e.textContent ?? "") : null;
}

async function loadFromXml(source: FileSource, fileName: string): Promise<LoadResult> {
  const file = await source.get(fileName);
  if (!file) return { lyrics: null, message: `「${fileName}」を開けません` };
  const doc = parseXml(await readXml(file));
  if (!doc) return { lyrics: null, message: `「${fileName}」の読み込みに失敗しました: XML の形式が正しくありません` };

  const entry = elements(doc, "entry")[0];
  if (!entry) return missing({});

  const found: Partial<Lyrics> = { title: childText(entry, "title", ATOM) ?? "", offset: 0, speed: 1 };
  const enc = childText(entry, "encoding", NTYPE);
  if (enc !== null && isSupportedEncoding(enc.trim())) found.encoding = enc.trim();
  const offset = parseDouble(childText(entry, "offset", NTYPE));
  if (offset !== null) found.offset = offset;
  const speed = parseDouble(childText(entry, "speed", NTYPE));
  if (speed !== null) found.speed = Math.min(5, Math.max(0, speed));

  // Windows 版はファイルの存在を確かめてから採用する
  for (const link of elements(entry, "link")) {
    const href = link.getAttribute("href");
    if (href === null) {
      return { lyrics: null, message: `次の <link> タグに href 属性が存在しません: ${link.outerHTML}` };
    }
    if (!(await source.get(href))) continue;
    const rel = link.getAttribute("rel");
    const type = link.getAttribute("type");
    if (rel === "alternate") {
      found.lyricsFile = href;
    } else if (rel === "enclosure" && type !== null) {
      switch (type) {
        case "text/plain":
          if (/\.(repl|rep)\.txt$/i.test(href)) found.replacementWordsFile = href;
          break;
        case "image/png":
        case "iamge/png": // 古い XML の綴り誤りにも対応している
        case "image/jpeg":
        case "image/bmp":
          found.imageFile = href;
          break;
        default:
          if (type.startsWith("video/")) found.videoFile = href;
          else if (type.startsWith("audio/")) found.soundFile = href;
      }
    }
  }
  // XML が指す動画・音声がないときは、歌詞ファイルと同じ名前のものを使う（Web 版で追加。
  // スターターパックにも、XML が音声を指しているのに動画しか入っていないものがある。変換した MP4 などを置いたときにも使える）
  if (!found.videoFile && !found.soundFile && found.lyricsFile) {
    const base = found.lyricsFile.replace(/\.[^./]+$/, "").toLowerCase();
    for (const n of source.names()) {
      if (!n.toLowerCase().startsWith(base + ".")) continue;
      const ext = n.slice(base.length).toLowerCase();
      if (VIDEO_EXTENSIONS.includes(ext)) found.videoFile = n;
      else if (AUDIO_EXTENSIONS.includes(ext)) found.soundFile ??= n;
    }
  }
  return complete(source, found);
}

async function loadFromLrc(source: FileSource, fileName: string): Promise<LoadResult> {
  const base = baseNameOf(fileName);
  const found: Partial<Lyrics> = { title: base, offset: 0, speed: 1 };
  const names = source.names();
  const has = (n: string) => names.some((x) => x.toLowerCase() === n.toLowerCase());

  if (has(`${base}.rep.txt`)) found.replacementWordsFile = `${base}.rep.txt`;
  if (has(`${base}.repl.txt`)) found.replacementWordsFile = `${base}.repl.txt`;
  if (has(`${base}.lrc`)) found.lyricsFile = `${base}.lrc`;

  for (const n of names) {
    if (!n.toLowerCase().startsWith(base.toLowerCase() + ".")) continue;
    const ext = n.slice(base.length).toLowerCase();
    if (VIDEO_EXTENSIONS.includes(ext)) found.videoFile = n;
    else if (AUDIO_EXTENSIONS.includes(ext)) found.soundFile = n;
    else if (IMAGE_EXTENSIONS.includes(ext)) found.imageFile = n;
  }
  return complete(source, found);
}

function missing(found: Partial<Lyrics>): LoadResult {
  let message = "動画またはサウンドファイルがありません";
  if (!found.replacementWordsFile) message = "置換ファイル(.rep.txt, .repl.txt)がありません";
  else if (!found.lyricsFile) message = "歌詞ファイル(.lrc)がありません";
  return { lyrics: null, message };
}

async function complete(source: FileSource, found: Partial<Lyrics>): Promise<LoadResult> {
  if (!found.replacementWordsFile || !found.lyricsFile || !(found.videoFile || found.soundFile)) return missing(found);

  const lyrics: Lyrics = {
    title: found.title ?? "",
    offset: found.offset ?? 0,
    speed: found.speed ?? 1,
    wipeEnabled: false,
    lines: [],
    replacementWords: [],
    lyricsFile: found.lyricsFile,
    replacementWordsFile: found.replacementWordsFile,
    soundFile: found.soundFile,
    videoFile: found.videoFile,
    imageFile: found.imageFile,
    encoding: found.encoding,
    source,
  };
  const r = await readLyricsFiles(lyrics);
  if (!r.ok) return { lyrics: null, message: r.message };
  return { lyrics, message: r.message };
}

/**
 * 置換ファイルと歌詞ファイルを読み、lyrics を更新する（読み込み時と「置換後歌詞表示」の再読み込みで使う）。
 * 歌詞にタイムタグで始まる行がなければ失敗し、lyrics は変えない。
 */
export async function readLyricsFiles(lyrics: Lyrics): Promise<{ ok: boolean; message?: string }> {
  const replFile = await lyrics.source.get(lyrics.replacementWordsFile);
  const lrcFile = await lyrics.source.get(lyrics.lyricsFile);
  if (!replFile || !lrcFile) return { ok: false, message: "ファイルを読み込めません" };

  const table = parseReplacementWords((await readText(replFile, lyrics.encoding)).text);
  const parsed = parseLrc((await readText(lrcFile, lyrics.encoding)).text, table);
  if (!parsed) {
    return { ok: false, message: `「${lyrics.lyricsFile}」にはタイムタグで始まる行がありません` };
  }
  lyrics.replacementWords = table;
  lyrics.lines = parsed.lines;
  lyrics.wipeEnabled = parsed.wipeEnabled;
  return { ok: true, message: parsed.warning };
}

/** 置換ファイル（1 行に「置換前,読み」）を読む。最初に出てきたものを使い、置換前の長い順に並べる */
export function parseReplacementWords(text: string): ReplacementTable {
  const words = new Map<string, string>();
  for (const l of linesWithoutBlank(text)) {
    if (!l.includes(",")) continue;
    const values = l.split(",").filter((v) => v !== "");
    if (values.length < 2) continue;
    const key = toLyricsWords(values[0].trim(), false);
    if (key === "" || key.includes(" ")) continue;
    if (words.has(key)) continue;
    const value = toLyricsWords(values[1], true);
    if (value !== "") words.set(key, value);
  }
  // Array.prototype.sort は安定ソートなので、同じ長さは出てきた順のまま
  return [...words].sort((a, b) => b[0].length - a[0].length);
}

/** LRC を読む。タイムタグで始まる行がなければ null */
export function parseLrc(
  text: string,
  table: ReplacementTable,
): { lines: LyricLine[]; wipeEnabled: boolean; warning?: string } | null {
  let raw: string[] = [];
  let wipeEnabled = false;
  for (const l of linesWithoutBlank(text)) {
    const m = /^\[\d{2}:\d{2}:\d{2}\](.*\[\d{2}:\d{2}:\d{2}\])?/.exec(l);
    if (m) {
      raw.push(l);
      if (m[1] !== undefined) wipeEnabled = true;
    }
  }
  if (raw.length === 0) return null;

  const trimmed = trimInvalidTimeTags(raw);
  raw = complementLineEndTimeTag(trimmed.lines);

  const lines = raw.map((r): LyricLine => {
    const text = stripTimeTags(r);
    const words: string[] = [];
    const yomi: string[] = [];
    for (const t of text.split(/[ 　\t]/).filter((s) => s !== "")) {
      for (const word of toLyricsWords(t, false).split(" ").filter((s) => s !== "")) {
        words.push(word);
        yomi.push(toHiragana(word, table));
      }
    }
    return { textWithTimeTag: r, timePosition: timeTagToSeconds(r), text, words, yomi };
  });
  return { lines, wipeEnabled, warning: trimmed.warning };
}

/** 一つ前より小さいタイムタグを取り除く */
function trimInvalidTimeTags(lines: string[]): { lines: string[]; warning?: string } {
  const warnings: string[] = [];
  const out = lines.map((words) => {
    const matches = [...words.matchAll(TIME_TAG_G)];
    const invalid: number[] = [];
    let previous = 0;
    matches.forEach((m, i) => {
      const ts = timeTagToSeconds(m[0]);
      if (i > 0 && ts < previous) {
        invalid.unshift(m.index);
        warnings.push(`${m[0]} は、一つ前の ${matches[i - 1][0]} よりも小さい値のタイムタグです。`);
      } else {
        previous = ts;
      }
    });
    let s = words;
    for (const o of invalid) s = s.slice(0, o) + s.slice(o + TIME_TAG_LENGTH);
    return s;
  });
  return { lines: out, warning: warnings.length > 0 ? warnings.join("\n") : undefined };
}

/** 行末にタイムタグがなければ、次の行の最初のタイムタグ（なければその行の最後のタイムタグ）を補う */
function complementLineEndTimeTag(lines: string[]): string[] {
  return lines.map((line, i) => {
    const m = /(\[\d{2}:\d{2}:\d{2}\])(?:(?!\[\d{2}:\d{2}:\d{2}\]).)+$/.exec(line);
    if (!m) return line;
    let tag = "";
    if (i < lines.length - 1) {
      const next = lines[i + 1].slice(0, TIME_TAG_LENGTH);
      if (timeTagToSeconds(next) >= timeTagToSeconds(m[1])) tag = next;
    }
    return line + (tag || m[1]);
  });
}

/** .NET の Double.TryParse 相当（数値として読めなければ null） */
function parseDouble(s: string | null): number | null {
  if (s === null) return null;
  const t = s.trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) return null;
  return Number(t);
}

// ---- ワイプ表示 ----

export interface WipeChar {
  char: string;
  /** この文字のワイプを始める時刻と終える時刻（秒。曲の先頭から。オフセットは含まない） */
  start: number;
  end: number;
}

/**
 * タイムタグ付きの行を、文字ごとのワイプ時刻に分ける（WipeTextBlock.Parse の移植）。
 * タグとタグの間の時間を、その区間の文字に文字幅の比で割り振る。空白は幅 0。
 * 連続したタグ（間に文字がない）はその間ワイプを止める。
 * widthOf は文字の表示幅を返す関数。
 */
export function wipeChars(taggedText: string, widthOf: (c: string) => number): WipeChar[] {
  const tagged = taggedText.replace(/　/g, "  ");
  const re = /\[(\d{2}):(\d{2}):(\d{2})\]((?:(?!\[\d{2}:\d{2}:\d{2}\]).)*)/g;
  const out: WipeChar[] = [];
  let prevLyric: string | null = null;
  let prevTime = 0;
  for (const m of tagged.matchAll(re)) {
    const time = Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 100;
    if (prevLyric !== null && prevLyric !== "") {
      const chars = [...prevLyric];
      const widths = chars.map((c) => (/\s/.test(c) ? 0 : widthOf(c)));
      const sum = widths.reduce((a, b) => a + b, 0);
      const duration = time - prevTime;
      let t = prevTime;
      chars.forEach((c, i) => {
        const d = sum === 0 ? duration / chars.length : (widths[i] / sum) * duration;
        out.push({ char: c, start: t, end: t + d });
        t += d;
      });
    }
    prevTime = time;
    prevLyric = m[4];
  }
  // 最後のタグより後ろの文字（行末にタグがない場合）は時間を割り振れないので、最後のタグで一気にワイプする
  if (prevLyric) for (const c of prevLyric) out.push({ char: c, start: prevTime, end: prevTime });
  return out;
}
