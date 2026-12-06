/**
 * 順位の飾り（Web 版で追加）
 *   - 1〜3 位のカップ（金・銀・銅）
 *   - 前回順位と比べた上がり下がり（▲2・▼1・→）
 * 配信用の画面・採点結果のダイアログ・参加者向けのページで同じものを使う。
 */

export type RankChange = { dir: "up" | "down" | "same"; diff: number };

/** 前回順位と比べる。どちらかがなければ null（初めての参加など） */
export function rankChange(rank: number | null, previousRank: number | null): RankChange | null {
  if (rank === null || previousRank === null) return null;
  const diff = previousRank - rank;
  return { dir: diff > 0 ? "up" : diff < 0 ? "down" : "same", diff: Math.abs(diff) };
}

export function rankChangeText(c: RankChange): string {
  return c.dir === "up" ? `▲${c.diff}` : c.dir === "down" ? `▼${c.diff}` : "→";
}

export function rankChangeLabel(c: RankChange): string {
  return c.dir === "up" ? `前回より ${c.diff} 位上がった` : c.dir === "down" ? `前回より ${c.diff} 位下がった` : "前回と同じ順位";
}

const CUP_COLORS: Record<number, [fill: string, name: string]> = {
  1: ["#f5c542", "金"],
  2: ["#cfd6de", "銀"],
  3: ["#d48a4e", "銅"],
};

/** 1〜3 位ならカップ（色付きの SVG）。それ以外は null */
export function cupSvg(rank: number | null, doc: Document = document): SVGSVGElement | null {
  const c = rank === null ? undefined : CUP_COLORS[rank];
  if (!c) return null;
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", `cup cup-${rank}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `${c[1]}のカップ`);
  // 杯・取っ手・台。輪郭は暗めの色で、明るい背景でも暗い背景でも見えるように
  svg.innerHTML =
    `<g stroke="#3b2a05" stroke-width="1.2" stroke-linejoin="round">` +
    `<path d="M5 5H2.5v1.5A4 4 0 0 0 7 10.4M19 5h2.5v1.5A4 4 0 0 1 17 10.4" fill="none" stroke="${c[0]}" stroke-width="2"/>` +
    `<path d="M6 3h12v5.5a6 6 0 0 1-12 0z" fill="${c[0]}"/>` +
    `<path d="M10.5 14.2h3v3.3h-3z" fill="${c[0]}"/>` +
    `<path d="M7 17.5h10v3.5H7z" fill="${c[0]}"/>` +
    `</g>`;
  return svg;
}

/** 三角・矢印の形（24×24）。文字の三角はフォントによって上下の位置がずれるので、図で描いて数字と中央をそろえる */
const CHANGE_SHAPES: Record<RankChange["dir"], string> = {
  up: "M12 4L22 20H2z",
  down: "M2 4H22L12 20z",
  same: "M3 10.5H15V5l7 7-7 7v-5.5H3z",
};

/** 上がり下がりの印（span）。比べられなければ null */
export function rankChangeElement(rank: number | null, previousRank: number | null, doc: Document = document): HTMLSpanElement | null {
  const c = rankChange(rank, previousRank);
  if (!c) return null;
  const span = doc.createElement("span");
  span.className = `rank-change rank-${c.dir}`;
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", CHANGE_SHAPES[c.dir]);
  path.setAttribute("fill", "currentColor");
  svg.append(path);
  span.append(svg);
  if (c.dir !== "same") span.append(String(c.diff));
  span.title = rankChangeLabel(c);
  span.setAttribute("aria-label", rankChangeLabel(c));
  span.setAttribute("role", "img");
  return span;
}
