/**
 * 同じ放送で公開した複数曲の合計ランキング（Web 版で追加）
 *
 * 公開した採点結果にはユーザー ID を含めない（プライバシー保護のため）。
 * そのため、同じ名前で参加した曲の点数を合算して放送全体の通しランキングを作る。
 * 同じ名前の別の人は 1 人として数える。名前を付けていない人（「名無し」）は、別の人どうしが 1 人にまとまって
 * 上位に入ってしまうので、合計に入れない（空の名前も同じ）。
 * 各曲の名前と点数は /play/api/results/<ID>/broadcast からまとめて読む（worker/results.ts の broadcastRanking）。
 */

/** 名前を付けていない参加者の名前（src/core/game.ts の Player.name と同じ。worker/results.ts にも同じ値がある） */
export const ANONYMOUS_NAME = "名無し";

/** 合計に入れる名前か（「名無し」と空の名前は入れない） */
export function isRankedName(name: string): boolean {
  const n = name.trim();
  return n !== "" && n !== ANONYMOUS_NAME;
}

/** /play/api/results/<ID>/broadcast の応答 */
export interface BroadcastRankingResponse {
  songs: BroadcastSongResult[];
  /** 放送の一覧にあるのに読めなかった曲の数 */
  missing: number;
}

/** 何曲を集計したか（読めなかった曲があれば、その数も） */
export function broadcastSummary(loaded: number, missing: number): string {
  return missing > 0 ? `${loaded + missing} 曲中 ${loaded} 曲を集計（${missing} 曲は読み込めませんでした）` : `${loaded} 曲を集計`;
}

export interface BroadcastSongResult {
  id: string;
  title: string;
  playedAt: string;
  ranking: { name: string; score: number }[];
}

export interface BroadcastTotalRow {
  rank: number;
  name: string;
  total: number;
  /** 参加した曲数 */
  songs: number;
  /** 各曲の点数（songs と同じ順。不参加なら null） */
  scores: (number | null)[];
}

/**
 * 同じ放送で公開した曲の結果を参加者名ごとに合計し、同点同順位で並べる。「名無し」と空の名前は入れない。
 * 1 曲の中に同じ名前が複数いる場合は、その曲の最高点のみ 1 回ぶんとして扱う。
 */
export function aggregateBroadcastRanking(songs: readonly BroadcastSongResult[]): BroadcastTotalRow[] {
  const rows = new Map<string, Omit<BroadcastTotalRow, "rank">>();
  songs.forEach((song, i) => {
    const perSong = new Map<string, number>();
    for (const r of song.ranking) {
      if (!isRankedName(r.name)) continue;
      const prev = perSong.get(r.name);
      if (prev === undefined || r.score > prev) perSong.set(r.name, r.score);
    }
    for (const [name, score] of perSong) {
      let row = rows.get(name);
      if (!row) {
        row = { name, total: 0, songs: 0, scores: songs.map(() => null) };
        rows.set(name, row);
      }
      row.total += score;
      row.songs++;
      row.scores[i] = score;
    }
  });
  const sorted = [...rows.values()].sort((a, b) => b.total - a.total || b.songs - a.songs || a.name.localeCompare(b.name, "ja"));
  let rank = 0;
  return sorted.map((r, i) => {
    if (i === 0 || r.total !== sorted[i - 1].total) rank = i + 1;
    return { rank, ...r };
  });
}
