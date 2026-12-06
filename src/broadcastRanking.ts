/**
 * 同じ放送で公開した複数曲の合計ランキング（Web 版で追加）
 *
 * 公開した採点結果にはユーザー ID を含めない（プライバシー保護のため）。
 * そのため、同じ名前で参加した曲の点数を合算して放送全体の通しランキングを作る。
 */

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
 * 同じ放送で公開した曲の結果を参加者名ごとに合計し、同点同順位で並べる。
 * 1 曲の中に同じ名前が複数いる場合は、その曲の最高点のみ 1 回ぶんとして扱う。
 */
export function aggregateBroadcastRanking(songs: readonly BroadcastSongResult[]): BroadcastTotalRow[] {
  const rows = new Map<string, Omit<BroadcastTotalRow, "rank">>();
  songs.forEach((song, i) => {
    const perSong = new Map<string, number>();
    for (const r of song.ranking) {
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
