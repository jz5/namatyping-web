/**
 * フォントファイルから名前を読む（Web 版で追加）
 *
 * Local Font Access API（queryLocalFonts）が返すフォントの名前は英語なので、
 * フォントファイル（SFNT：TrueType・OpenType・TTC）の name テーブルから日本語の名前を読む。
 * OS/2 テーブルのコードページ（JIS）も見て、日本語のフォントかどうかを決める。
 *
 * ファイルは大きいことがあるので、必要なところだけを read で読む（Blob.slice を使う）。
 */

/** offset から length バイトを読む */
export type ReadBytes = (offset: number, length: number) => Promise<DataView>;

export interface FontNames {
  /** PostScript 名（name ID 6）。TTC の中のどのフォントかを見分けるのに使う */
  postscriptName: string;
  /** 英語のファミリー名（name ID 16、なければ 1） */
  family: string;
  /** 日本語のファミリー名。なければ空 */
  familyJa: string;
  /** 日本語の名前があるか、OS/2 のコードページに JIS がある */
  japanese: boolean;
}

const TAG_TTCF = 0x74746366; // "ttcf"
const TAG_NAME = 0x6e616d65; // "name"
const TAG_OS2 = 0x4f532f32; // "OS/2"
const MAX_FONTS_IN_COLLECTION = 64;

export function blobReader(blob: Blob): ReadBytes {
  return async (offset, length) => new DataView(await blob.slice(offset, offset + length).arrayBuffer());
}

export function bufferReader(buffer: ArrayBuffer): ReadBytes {
  return async (offset, length) => new DataView(buffer.slice(offset, offset + length));
}

/** ファイルの中のフォントそれぞれの名前を読む（TTC なら複数） */
export async function readFontNames(read: ReadBytes): Promise<FontNames[]> {
  const head = await read(0, 12);
  if (head.byteLength < 12) return [];
  if (head.getUint32(0) !== TAG_TTCF) return [await readFont(read, 0)];
  const count = Math.min(head.getUint32(8), MAX_FONTS_IN_COLLECTION);
  const offsets = await read(12, count * 4);
  const fonts: FontNames[] = [];
  for (let i = 0; i < count; i++) fonts.push(await readFont(read, offsets.getUint32(i * 4)));
  return fonts;
}

async function readFont(read: ReadBytes, offset: number): Promise<FontNames> {
  const dir = await read(offset, 12);
  const numTables = dir.getUint16(4);
  const records = await read(offset + 12, numTables * 16);
  let name: { offset: number; length: number } | null = null;
  let os2: { offset: number; length: number } | null = null;
  for (let i = 0; i < numTables; i++) {
    const tag = records.getUint32(i * 16);
    const table = { offset: records.getUint32(i * 16 + 8), length: records.getUint32(i * 16 + 12) };
    if (tag === TAG_NAME) name = table;
    else if (tag === TAG_OS2) os2 = table;
  }
  const names = name ? parseNameTable(await read(name.offset, name.length)) : [];
  const pick = (ids: number[], ja: boolean) => {
    for (const id of ids) {
      const hit = names.find((n) => n.nameId === id && n.japanese === ja && n.text !== "");
      if (hit) return hit.text;
    }
    return "";
  };
  const familyJa = pick([16, 1], true);
  let jis = false;
  if (os2 && os2.length >= 82) {
    const t = await read(os2.offset, 82);
    // version 1 以降の ulCodePageRange1 の bit 17 が JIS/Japan
    if (t.getUint16(0) >= 1) jis = (t.getUint32(78) & (1 << 17)) !== 0;
  }
  return {
    postscriptName: pick([6], false) || pick([6], true),
    family: pick([16, 1], false) || familyJa,
    familyJa,
    japanese: familyJa !== "" || jis,
  };
}

interface NameRecord {
  nameId: number;
  japanese: boolean;
  text: string;
}

/** name テーブル。Windows（UTF-16）と Mac（英語・日本語）の名前を読む */
export function parseNameTable(t: DataView): NameRecord[] {
  if (t.byteLength < 6) return [];
  const count = t.getUint16(2);
  const stringOffset = t.getUint16(4);
  const out: NameRecord[] = [];
  for (let i = 0; i < count; i++) {
    const r = 6 + i * 12;
    if (r + 12 > t.byteLength) break;
    const platform = t.getUint16(r);
    const encoding = t.getUint16(r + 2);
    const language = t.getUint16(r + 4);
    const nameId = t.getUint16(r + 6);
    const length = t.getUint16(r + 8);
    const start = stringOffset + t.getUint16(r + 10);
    if (![1, 6, 16].includes(nameId) || start + length > t.byteLength) continue;
    const bytes = new Uint8Array(t.buffer, t.byteOffset + start, length);
    let text: string | null = null;
    let japanese = false;
    if (platform === 3 || platform === 0) {
      // Windows・Unicode：UTF-16BE。言語は 0x0409 などの LCID、日本語は 0x0411
      text = new TextDecoder("utf-16be").decode(bytes);
      japanese = platform === 3 && language === 0x0411;
      if (platform === 3 && !japanese && (language & 0xff) !== 0x09) continue; // 英語と日本語のほかは使わない
    } else if (platform === 1 && encoding === 0 && language === 0) {
      text = new TextDecoder("latin1").decode(bytes); // Mac の英語（MacRoman。名前は ASCII がほとんど）
    } else if (platform === 1 && encoding === 1 && language === 11) {
      text = decodeShiftJis(bytes); // Mac の日本語
      japanese = true;
    }
    if (text !== null) out.push({ nameId, japanese, text: text.replace(/\0/g, "").trim() });
  }
  return out;
}

function decodeShiftJis(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("shift_jis").decode(bytes);
  } catch {
    return null;
  }
}
