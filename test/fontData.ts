/**
 * テスト用に、名前と OS/2 だけを持つ小さなフォントファイル（SFNT）を作る
 */
interface NameEntry {
  platform: number;
  encoding: number;
  language: number;
  nameId: number;
  text: string;
}

function utf16be(text: string): number[] {
  const out: number[] = [];
  for (const c of text) {
    const code = c.charCodeAt(0);
    out.push(code >> 8, code & 0xff);
  }
  return out;
}

function nameTable(entries: NameEntry[]): number[] {
  const strings: number[] = [];
  const records: number[] = [];
  const u16 = (v: number) => [v >> 8, v & 0xff];
  for (const e of entries) {
    const bytes = e.platform === 1 ? [...e.text].map((c) => c.charCodeAt(0)) : utf16be(e.text);
    records.push(...u16(e.platform), ...u16(e.encoding), ...u16(e.language), ...u16(e.nameId), ...u16(bytes.length), ...u16(strings.length));
    strings.push(...bytes);
  }
  return [...u16(0), ...u16(entries.length), ...u16(6 + entries.length * 12), ...records, ...strings];
}

function os2Table(japanese: boolean): number[] {
  const t = new Array(86).fill(0);
  t[1] = 1; // version 1
  if (japanese) t[78 + 1] = 0x02; // ulCodePageRange1 の bit 17
  return t;
}

/** フォント 1 つ分（offset はファイルの中での位置。テーブルの位置はファイルの先頭から数える） */
function font(offset: number, entries: NameEntry[], jis: boolean): { header: number[]; tables: number[] } {
  const name = nameTable(entries);
  const os2 = os2Table(jis);
  const u16 = (v: number) => [v >> 8, v & 0xff];
  const u32 = (v: number) => [(v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
  const headerLength = 12 + 2 * 16;
  const nameAt = offset + headerLength;
  const os2At = nameAt + name.length;
  const header = [
    ...u32(0x00010000),
    ...u16(2),
    0, 0, 0, 0, 0, 0,
    ...[..."OS/2"].map((c) => c.charCodeAt(0)), ...u32(0), ...u32(os2At), ...u32(os2.length),
    ...[..."name"].map((c) => c.charCodeAt(0)), ...u32(0), ...u32(nameAt), ...u32(name.length),
  ];
  return { header, tables: [...name, ...os2] };
}

export interface TestFont {
  family: string;
  postscript: string;
  familyJa?: string;
  jis?: boolean;
}

function entriesOf(f: TestFont): NameEntry[] {
  const e: NameEntry[] = [
    { platform: 3, encoding: 1, language: 0x0409, nameId: 1, text: f.family },
    { platform: 3, encoding: 1, language: 0x0409, nameId: 6, text: f.postscript },
    { platform: 3, encoding: 1, language: 0x040c, nameId: 1, text: "nom français" }, // 使わない言語
  ];
  if (f.familyJa) e.push({ platform: 3, encoding: 1, language: 0x0411, nameId: 16, text: f.familyJa });
  return e;
}

export function buildFont(f: TestFont): ArrayBuffer {
  const { header, tables } = font(0, entriesOf(f), f.jis ?? false);
  return new Uint8Array([...header, ...tables]).buffer;
}

/** TTC（複数のフォントを 1 つのファイルに入れたもの） */
export function buildCollection(fonts: TestFont[]): ArrayBuffer {
  const u32 = (v: number) => [(v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
  const headLength = 12 + fonts.length * 4;
  const parts: number[][] = [];
  const offsets: number[] = [];
  let at = headLength;
  for (const f of fonts) {
    offsets.push(at);
    const { header, tables } = font(at, entriesOf(f), f.jis ?? false);
    parts.push([...header, ...tables]);
    at += header.length + tables.length;
  }
  const head = [..."ttcf"].map((c) => c.charCodeAt(0)).concat(u32(0x00010000), u32(fonts.length), ...offsets.map(u32));
  return new Uint8Array([...head, ...parts.flat()]).buffer;
}
