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

export function indexedDbRecords(): RecordStore {
  return {
    get: async (key) => (await run<SongRecord | undefined>("records", "readonly", (s) => s.get(key))) ?? null,
    put: (r) => run("records", "readwrite", (s) => s.put(r, r.key)),
    all: () => run<SongRecord[]>("records", "readonly", (s) => s.getAll()),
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

/** 読み込んだファイルを確かめる。おかしければ例外 */
export function parseRecordsFile(text: string): SongRecord[] {
  const data = JSON.parse(text) as Partial<RecordsFile>;
  if (data?.app !== "namatyping-web" || data.kind !== "records" || !Array.isArray(data.songs)) {
    throw new Error("ニコ生タイピング Web 版の記録のファイルではありません");
  }
  return data.songs.filter((s) => {
    if (typeof s?.key !== "string" || typeof s.players !== "object" || s.players === null || Array.isArray(s.players)) return false;
    return Object.values(s.players).every(
      (p) =>
        typeof p === "object" &&
        p !== null &&
        typeof p.best === "number" &&
        typeof p.last === "number" &&
        typeof p.plays === "number" &&
        Array.isArray(p.history),
    );
  });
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
