/**
 * 曲ごとの点数の記録（Web 版で追加）
 *
 * 曲は歌詞の中身のハッシュ（src/core/songInfo.ts の songKey）で見分ける。
 * 参加者はユーザー ID で見分け、名前は最後に使ったものを残す。
 * 点数は曲ごとに 1000 点満点にそろえたものなので、同じ曲どうしで比べられる。
 * 記録はこのブラウザの中（IndexedDB）だけに置く。サーバーには送らない。
 */
import { run } from "./db";

export interface PlayerRecord {
  name: string;
  /** 自己ベスト */
  best: number;
  bestAt: string;
  /** 前回の点数 */
  last: number;
  lastAt: string;
  plays: number;
  /** 最近の点数（新しい順、10 回まで） */
  history: { score: number; at: string }[];
}

export interface SongRecord {
  key: string;
  title: string;
  plays: number;
  lastPlayedAt: string;
  /** この曲の最高点（全員の中で） */
  best: { userId: string; name: string; score: number; at: string } | null;
  players: Record<string, PlayerRecord>;
}

/** 1 人ぶんの、今回の結果と記録との比べ */
export interface PlayOutcome {
  /** 今回より前の自己ベスト（初めてなら null） */
  bestBefore: number | null;
  /** 前回の点数（初めてなら null） */
  lastBefore: number | null;
  plays: number;
  /** 自己ベストを更新した（2 回目以降で、前より高い） */
  newBest: boolean;
  /** この曲の最高点を更新した（前の最高点があり、それより高い） */
  newSongBest: boolean;
}

const HISTORY = 10;

/** 今回の結果を記録に足す。record は書き換えずに新しいものを返す */
export function applyPlay(
  record: SongRecord | null,
  song: { key: string; title: string },
  results: { userId: string; name: string; score: number }[],
  at: string,
): { record: SongRecord; outcomes: Map<string, PlayOutcome> } {
  const next: SongRecord = record
    ? { ...record, players: { ...record.players } }
    : { key: song.key, title: song.title, plays: 0, lastPlayedAt: at, best: null, players: {} };
  next.title = song.title || next.title;
  next.plays++;
  next.lastPlayedAt = at;
  const songBestBefore = record?.best?.score ?? null;
  const outcomes = new Map<string, PlayOutcome>();
  for (const r of results) {
    const before = next.players[r.userId];
    const p: PlayerRecord = before
      ? { ...before, history: [...before.history] }
      : { name: r.name, best: r.score, bestAt: at, last: r.score, lastAt: at, plays: 0, history: [] };
    p.name = r.name;
    if (!before || r.score > p.best) {
      p.best = r.score;
      p.bestAt = at;
    }
    p.last = r.score;
    p.lastAt = at;
    p.plays++;
    p.history = [{ score: r.score, at }, ...p.history].slice(0, HISTORY);
    next.players[r.userId] = p;
    outcomes.set(r.userId, {
      bestBefore: before?.best ?? null,
      lastBefore: before?.last ?? null,
      plays: p.plays,
      newBest: before !== undefined && r.score > before.best,
      newSongBest: songBestBefore !== null && r.score > songBestBefore,
    });
    if (r.score > 0 && (!next.best || r.score > next.best.score)) next.best = { userId: r.userId, name: r.name, score: r.score, at };
  }
  return { record: next, outcomes };
}

export interface RecordStore {
  get(key: string): Promise<SongRecord | null>;
  put(record: SongRecord): Promise<void>;
  all(): Promise<SongRecord[]>;
  clear(): Promise<void>;
}

/** IndexedDB の記録。前の版で読み込んだ形のおかしい記録が残っていても、読み出すときに直す（直せないものは無いものとする） */
export function indexedDbRecords(): RecordStore {
  return {
    get: async (key) => normalizeSongRecord(await run<unknown>("records", "readonly", (s) => s.get(key))),
    put: (r) => run("records", "readwrite", (s) => s.put(r, r.key)),
    all: async () => (await run<unknown[]>("records", "readonly", (s) => s.getAll())).map(normalizeSongRecord).filter((r) => r !== null),
    clear: () => run("records", "readwrite", (s) => s.clear()),
  };
}

export function memoryRecords(): RecordStore {
  const map = new Map<string, SongRecord>();
  return {
    get: async (key) => map.get(key) ?? null,
    put: async (r) => void map.set(r.key, r),
    all: async () => [...map.values()],
    clear: async () => map.clear(),
  };
}

/** 書き出したファイル（JSON）の形 */
export interface RecordsFile {
  app: "namatyping-web";
  kind: "records";
  version: 1;
  exportedAt: string;
  songs: SongRecord[];
}

export function exportRecords(songs: SongRecord[], at: string): RecordsFile {
  return { app: "namatyping-web", kind: "records", version: 1, exportedAt: at, songs };
}

/** 読み込むファイルの大きさの上限 */
export const RECORDS_FILE_MAX_BYTES = 20 * 1024 * 1024;

/**
 * 読み込んだファイルを確かめる。記録のファイルでなければ例外。
 * 曲・参加者・最近の点数は 1 つずつ確かめ、直せるものは直し、直せないものは捨てる。捨てた曲の数を skipped で返す
 */
export function parseRecordsFile(text: string): { songs: SongRecord[]; skipped: number } {
  let data: Partial<RecordsFile>;
  try {
    data = JSON.parse(text) as Partial<RecordsFile>;
  } catch {
    throw new Error("JSON のファイルではありません");
  }
  if (data?.app !== "namatyping-web" || data.kind !== "records" || !Array.isArray(data.songs)) {
    throw new Error("ニコ生タイピング Web 版の記録のファイルではありません");
  }
  const songs: SongRecord[] = [];
  let skipped = 0;
  for (const raw of data.songs as unknown[]) {
    const song = normalizeSongRecord(raw);
    if (song) songs.push(song);
    else skipped++;
  }
  return { songs, skipped };
}

/** ファイルから記録を読み込み、今の記録に合わせて保存する */
export async function importRecordsFile(
  file: { size: number; text(): Promise<string> },
  store: RecordStore,
): Promise<{ imported: number; skipped: number }> {
  if (file.size > RECORDS_FILE_MAX_BYTES) {
    throw new Error(`ファイルが大きすぎます（${Math.floor(RECORDS_FILE_MAX_BYTES / 1024 / 1024)} MB まで）`);
  }
  const { songs, skipped } = parseRecordsFile(await file.text());
  for (const song of songs) await store.put(mergeRecords(await store.get(song.key), song));
  return { imported: songs.length, skipped };
}

/** 読み込みの結果の知らせ（例：「3 曲の記録を読み込みました。形のおかしい 1 曲は読み込みませんでした」） */
export function importRecordsMessage(r: { imported: number; skipped: number }): string {
  const msg = `${r.imported} 曲の記録を読み込みました`;
  return r.skipped > 0 ? `${msg}。形のおかしい ${r.skipped} 曲は読み込みませんでした` : msg;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isScore = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
/** 日時として読めれば ISO 形式にそろえて返す。読めなければ null */
function toIso(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

function normalizePlayer(userId: string, raw: unknown): PlayerRecord | null {
  if (!isObject(raw) || !isScore(raw.best) || !isScore(raw.last)) return null;
  const history: { score: number; at: string }[] = [];
  for (const h of Array.isArray(raw.history) ? (raw.history as unknown[]) : []) {
    const at = isObject(h) && isScore(h.score) ? toIso(h.at) : null;
    if (at) history.push({ score: (h as { score: number }).score, at });
  }
  const lastAt = toIso(raw.lastAt) ?? history[0]?.at ?? null;
  if (!lastAt) return null;
  return {
    name: typeof raw.name === "string" ? raw.name : userId,
    best: raw.best,
    bestAt: toIso(raw.bestAt) ?? lastAt,
    last: raw.last,
    lastAt,
    plays: isCount(raw.plays) ? Math.max(raw.plays, 1) : Math.max(history.length, 1),
    history: history.slice(0, HISTORY),
  };
}

/**
 * 1 曲ぶんの記録を確かめて直す。曲の見分け（key）や参加者の一覧がないなど、直せなければ null。
 * 形のおかしい参加者は捨て、この曲の最高点が読めなければ参加者の自己ベストから作り直す
 */
export function normalizeSongRecord(raw: unknown): SongRecord | null {
  if (!isObject(raw) || typeof raw.key !== "string" || raw.key === "" || !isObject(raw.players)) return null;
  const players: Record<string, PlayerRecord> = {};
  for (const [userId, p] of Object.entries(raw.players)) {
    if (userId === "__proto__") continue;
    const player = normalizePlayer(userId, p);
    if (player) players[userId] = player;
  }
  const list = Object.values(players);
  const latest = list.reduce<string | null>((m, p) => (m === null || p.lastAt > m ? p.lastAt : m), null);
  const lastPlayedAt = toIso(raw.lastPlayedAt) ?? latest;
  if (!lastPlayedAt) return null;
  let best: SongRecord["best"] = null;
  const b = raw.best;
  const bestAt = isObject(b) ? toIso(b.at) : null;
  if (isObject(b) && typeof b.userId === "string" && isScore(b.score) && bestAt) {
    best = { userId: b.userId, name: typeof b.name === "string" ? b.name : b.userId, score: b.score, at: bestAt };
  } else {
    for (const [userId, p] of Object.entries(players)) {
      if (p.best > 0 && (!best || p.best > best.score)) best = { userId, name: p.name, score: p.best, at: p.bestAt };
    }
  }
  return {
    key: raw.key,
    title: typeof raw.title === "string" ? raw.title : "",
    plays: isCount(raw.plays) ? raw.plays : list.reduce((n, p) => Math.max(n, p.plays), 0),
    lastPlayedAt,
    best,
    players,
  };
}

/** 読み込んだ記録を、今の記録に合わせる（自己ベスト・最高点は高いほう、回数は多いほう、名前と前回は新しいほう） */
export function mergeRecords(a: SongRecord | null, b: SongRecord): SongRecord {
  if (!a) return b;
  const newer = b.lastPlayedAt > a.lastPlayedAt ? b : a;
  const players: Record<string, PlayerRecord> = { ...a.players };
  for (const [id, p] of Object.entries(b.players)) {
    const q = players[id];
    if (!q) {
      players[id] = p;
      continue;
    }
    const newerP = p.lastAt > q.lastAt ? p : q;
    const bestP = p.best > q.best ? p : q;
    const seen = new Set<string>();
    players[id] = {
      name: newerP.name,
      best: bestP.best,
      bestAt: bestP.bestAt,
      last: newerP.last,
      lastAt: newerP.lastAt,
      plays: Math.max(p.plays, q.plays),
      history: [...p.history, ...q.history]
        .filter((h) => {
          const k = `${h.at}\0${h.score}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0))
        .slice(0, HISTORY),
    };
  }
  const bests = [a.best, b.best].filter((x) => x !== null);
  return {
    key: a.key,
    title: newer.title,
    plays: Math.max(a.plays, b.plays),
    lastPlayedAt: newer.lastPlayedAt,
    best: bests.sort((x, y) => y.score - x.score)[0] ?? null,
    players,
  };
}

// ---- 参加者ごとの戦績（採点・記録ツール用） ----

export interface PlayerSongEntry {
  songKey: string;
  title: string;
  best: number;
  bestAt: string;
  last: number;
  lastAt: string;
  plays: number;
  isSongBest: boolean;
  history: { score: number; at: string }[];
}

export interface PlayerSummary {
  userId: string;
  name: string;
  /** 記録のある曲数 */
  songs: number;
  /** 延べプレイ回数 */
  totalPlays: number;
  /** 自己ベストの平均点（四捨五入） */
  avgBest: number;
  /** この曲の最高点を持っている曲の数 */
  crowns: number;
  lastPlayedAt: string;
  /** 自己ベストの高い順 */
  entries: PlayerSongEntry[];
}

/** 曲ごとの記録から、参加者ごとの戦績をまとめる（延べ回数の多い順。同じなら平均自己ベストの高い順、それも同じなら最後に遊んだのが新しい順） */
export function summarizePlayers(songs: readonly SongRecord[]): PlayerSummary[] {
  const map = new Map<string, { userId: string; name: string; lastPlayedAt: string; entries: PlayerSongEntry[] }>();
  for (const s of songs) {
    for (const [userId, p] of Object.entries(s.players)) {
      let row = map.get(userId);
      if (!row) {
        row = { userId, name: p.name, lastPlayedAt: p.lastAt, entries: [] };
        map.set(userId, row);
      } else if (p.lastAt > row.lastPlayedAt) {
        row.name = p.name;
        row.lastPlayedAt = p.lastAt;
      }
      row.entries.push({
        songKey: s.key,
        title: s.title,
        best: p.best,
        bestAt: p.bestAt,
        last: p.last,
        lastAt: p.lastAt,
        plays: p.plays,
        isSongBest: s.best?.userId === userId && s.best.score === p.best,
        history: p.history,
      });
    }
  }
  return [...map.values()]
    .map((r): PlayerSummary => {
      const entries = [...r.entries].sort((a, b) => b.best - a.best || b.plays - a.plays);
      const totalPlays = entries.reduce((n, e) => n + e.plays, 0);
      const avgBest = entries.length > 0 ? Math.round(entries.reduce((n, e) => n + e.best, 0) / entries.length) : 0;
      const crowns = entries.filter((e) => e.isSongBest).length;
      return {
        userId: r.userId,
        name: r.name,
        songs: entries.length,
        totalPlays,
        avgBest,
        crowns,
        lastPlayedAt: r.lastPlayedAt,
        entries,
      };
    })
    .sort((a, b) => b.totalPlays - a.totalPlays || b.avgBest - a.avgBest || (a.lastPlayedAt < b.lastPlayedAt ? 1 : a.lastPlayedAt > b.lastPlayedAt ? -1 : 0));
}

/** 名前・ユーザー ID で参加者を絞り込む（全角・半角、大小文字、ひらがな・カタカナを区別しない） */
export function matchesPlayerQuery(p: Pick<PlayerSummary, "name" | "userId">, query: string): boolean {
  const q = normalizeQuery(query);
  if (q === "") return true;
  return normalizeQuery(p.name).includes(q) || normalizeQuery(p.userId).includes(q);
}

function normalizeQuery(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/g, "");
}
