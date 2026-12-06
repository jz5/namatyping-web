/**
 * 同じ放送で公開した複数曲の合計ランキング（Web 版で追加）
 *
 * 公開した採点結果にはユーザー ID を含めない（プライバシー保護のため）。代わりに、配信者のブラウザで放送ごとに作った
 * 仮 ID（src/participantId.ts）を付けて公開し、それで同じ人の曲の点数を合算する。同じ名前の別の人は別々に数え、
 * 途中で名前を変えた人は 1 人にまとめる（名前は最後の曲のもの）。
 * 仮 ID がない結果（この仕組みより前に公開したものなど）は名前で合算する。その名前の仮 ID が 1 人ぶんだけなら、その人に寄せる。
 * 名前を付けていない人（「名無し」）は、見た人が区別できないので合計に入れない（空の名前も同じ）。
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
  /** pid は仮 ID（ないこともある） */
  ranking: { name: string; score: number; pid?: string }[];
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
 * 同じ放送で公開した曲の結果を参加者ごと（仮 ID ごと。なければ名前ごと）に合計し、同点同順位で並べる。「名無し」と空の名前は入れない。
 * 1 曲の中に同じ参加者が複数いる場合（仮 ID がなく、同じ名前が複数いるとき）は、その曲の最高点のみ 1 回ぶんとして扱う。
 */
export function aggregateBroadcastRanking(songs: readonly BroadcastSongResult[]): BroadcastTotalRow[] {
  // 名前 → その名前で出てくる仮 ID
  const pidsByName = new Map<string, Set<string>>();
  for (const song of songs) {
    for (const r of song.ranking) {
      if (!r.pid || !isRankedName(r.name)) continue;
      const set = pidsByName.get(r.name) ?? new Set<string>();
      set.add(r.pid);
      pidsByName.set(r.name, set);
    }
  }
  const keyOf = (r: { name: string; pid?: string }): string => {
    if (r.pid) return `p:${r.pid}`;
    const pids = pidsByName.get(r.name);
    return pids?.size === 1 ? `p:${[...pids][0]}` : `n:${r.name}`;
  };
  const rows = new Map<string, Omit<BroadcastTotalRow, "rank">>();
  songs.forEach((song, i) => {
    const perSong = new Map<string, { name: string; score: number }>();
    for (const r of song.ranking) {
      if (!isRankedName(r.name)) continue;
      const key = keyOf(r);
      const prev = perSong.get(key);
      if (prev === undefined || r.score > prev.score) perSong.set(key, { name: r.name, score: r.score });
    }
    for (const [key, { name, score }] of perSong) {
      let row = rows.get(key);
      if (!row) {
        row = { name, total: 0, songs: 0, scores: songs.map(() => null) };
        rows.set(key, row);
      }
      // 名前は、あとの曲（プレイした順）のものにする
      row.name = name;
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
