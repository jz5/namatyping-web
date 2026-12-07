/**
 * 1 曲ごとの採点結果の保存（Web 版で追加）
 *
 * 番組に接続して曲を流すと、曲を終えて採点したときに採点結果（順位・点数・名前・判定の数）を
 * このブラウザの中（IndexedDB の plays）に自動で残す。次の曲を流しても消えない。
 * 設定で、1 曲ごとにファイル（JSON）としてダウンロードもできる。
 *
 * 参加者のコメントは残さない（歌詞を書き写したことになるのと、量が多くなるため）。判定の数だけ残す。
 * 1 曲 1 人あたり 100 バイトほど。100 人で 1 曲 10 KB くらい。
 *
 * 採点・記録ツール（play/records.html）で、配信ごとの合計や、何回かの配信を合わせた合計を見られる。
 */
import { run } from "./db";

export interface PlayEntry {
  rank: number | null;
  userId: string;
  name: string;
  /** この曲の点数（1000 点満点） */
  score: number;
  /** 判定の数 */
  great: number;
  good: number;
  skip: number;
  /** 判定なし（どの単語にも当たらなかったコメント） */
  none: number;
}

export interface PlayLog {
  /** 保存した採点結果の ID（曲を流し始めた時刻と乱数） */
  id: string;
  /** 曲を流し始めた時刻（ISO 8601） */
  startedAt: string;
  /** 採点結果を残した時刻 */
  savedAt: string;
  /** 番組 ID（lv…）。デモは "demo"、番組に接続していないときは "" */
  programId: string;
  programTitle: string;
  songKey: string | null;
  title: string;
  /** 難易度（1〜10。ふだんは 1〜5 で、とても速い曲だけ 6 以上） */
  level: number | null;
  results: PlayEntry[];
}

export const DEMO_PROGRAM = "demo";

/** ファイル（JSON）の形。1 曲ぶんでも、何曲ぶんでも同じ形 */
export interface PlaysFile {
  app: "namatyping-web";
  kind: "plays";
  version: 1;
  exportedAt: string;
  plays: PlayLog[];
}

export function playsFile(plays: PlayLog[], at: string): PlaysFile {
  return { app: "namatyping-web", kind: "plays", version: 1, exportedAt: at, plays };
}

/** 読み込んだファイルから採点結果を取り出す。おかしければ例外 */
export function parsePlaysFile(text: string): PlayLog[] {
  let data: Partial<PlaysFile>;
  try {
    data = JSON.parse(text) as Partial<PlaysFile>;
  } catch {
    throw new Error("JSON のファイルではありません");
  }
  if (data?.app !== "namatyping-web" || data.kind !== "plays" || !Array.isArray(data.plays)) {
    throw new Error("ニコ生タイピング Web 版の採点結果のファイルではありません");
  }
  return data.plays.filter((p) => typeof p?.id === "string" && typeof p.startedAt === "string" && Array.isArray(p.results));
}

/** ダウンロードするファイルの名前（例：namatyping-20261206-2130-曲名.json）。使えない文字は _ にする */
export function playFileName(p: Pick<PlayLog, "startedAt" | "title">, now = new Date(p.startedAt)): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const clean = (p.title || "曲名なし").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");
  const title = [...clean].slice(0, 40).join("");
  return `namatyping-${stamp}-${title}.json`;
}

function compareStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---- 配信ごとにまとめる ----

export interface Broadcast {
  /** まとめのキー（番組 ID。番組がなければ日付） */
  key: string;
  programId: string;
  programTitle: string;
  /** 古い順 */
  plays: PlayLog[];
}

/** 採点結果を配信（番組）ごとにまとめる。いちばん新しい曲がある配信が先 */
export function groupByBroadcast(plays: PlayLog[]): Broadcast[] {
  const map = new Map<string, Broadcast>();
  for (const p of [...plays].sort((a, b) => compareStr(a.startedAt, b.startedAt))) {
    const key = p.programId || `local-${localDate(p.startedAt)}`;
    let b = map.get(key);
    if (!b) map.set(key, (b = { key, programId: p.programId, programTitle: p.programTitle, plays: [] }));
    if (p.programTitle) b.programTitle = p.programTitle;
    b.plays.push(p);
  }
  return [...map.values()].sort((a, b) =>
    compareStr(b.plays[b.plays.length - 1].startedAt, a.plays[a.plays.length - 1].startedAt),
  );
}

function localDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ---- 何曲かを合わせた合計 ----

export interface TotalRow {
  rank: number;
  userId: string;
  name: string;
  total: number;
  /** 参加した曲の数 */
  songs: number;
  /** 曲ごとの点数（plays と同じ順。参加していなければ null） */
  scores: (number | null)[];
}

/**
 * 何曲かの点数を参加者ごとに合計して、順位を付ける（同点は同じ順位）。
 * 名前は、いちばん新しい曲で使った名前にする。
 */
export function totals(plays: PlayLog[]): TotalRow[] {
  const ordered = [...plays].sort((a, b) => compareStr(a.startedAt, b.startedAt));
  const rows = new Map<string, Omit<TotalRow, "rank">>();
  ordered.forEach((p, i) => {
    for (const r of p.results) {
      let row = rows.get(r.userId);
      if (!row) rows.set(r.userId, (row = { userId: r.userId, name: r.name, total: 0, songs: 0, scores: ordered.map(() => null) }));
      row.name = r.name;
      row.total += r.score;
      row.songs++;
      row.scores[i] = (row.scores[i] ?? 0) + r.score;
    }
  });
  const sorted = [...rows.values()].sort((a, b) => b.total - a.total || b.songs - a.songs);
  let rank = 0;
  return sorted.map((r, i) => {
    if (i === 0 || r.total !== sorted[i - 1].total) rank = i + 1;
    return { rank, ...r };
  });
}

/** 表をタブ区切りの文字にする（表計算ソフトに貼れる） */
export function toTsv(rows: (string | number | null)[][]): string {
  return rows.map((r) => r.map((v) => sheetText(v).replace(/[\t\r\n]/g, " ")).join("\t")).join("\r\n") + "\r\n";
}

/**
 * 表計算ソフトに渡す文字。参加者の名前などが = + - @ で始まると数式として動くので、先頭に ' を付けて文字のままにする。
 * 数値（点数など）はそのまま
 */
export function sheetText(v: string | number | null): string {
  if (typeof v !== "string") return String(v ?? "");
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

// ---- 保存場所 ----

export interface PlayStore {
  put(p: PlayLog): Promise<void>;
  all(): Promise<PlayLog[]>;
  delete(ids: string[]): Promise<void>;
}

export function indexedDbPlays(): PlayStore {
  return {
    put: (p) => run("plays", "readwrite", (s) => s.put(p, p.id)),
    all: () => run<PlayLog[]>("plays", "readonly", (s) => s.getAll()),
    delete: async (ids) => {
      for (const id of ids) await run("plays", "readwrite", (s) => s.delete(id));
    },
  };
}
