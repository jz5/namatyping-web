/**
 * 公開した採点結果のページ（/play/r/<ID>）
 *
 * 結果は /play/api/results/<ID> から読む。名前などは参加者が入れた文字なので、必ず textContent で出す。
 */
import "./results.css";
import { cupSvg, rankChangeElement } from "./rankBadge";
import { startAnalytics } from "./analytics";
import {
  aggregateBroadcastRanking,
  broadcastSummary,
  type BroadcastRankingResponse,
  type BroadcastSongResult,
  type BroadcastTotalRow,
} from "./broadcastRanking";

interface Entry {
  rank: number | null;
  name: string;
  score: number;
  previousRank: number | null;
  totalScore: number;
  results: Verdict[];
}
interface Verdict {
  no: number | null;
  rating: string;
  line: number | null;
  word: number | null;
  count: number | null;
  time: number | null;
}
interface Results {
  title: string;
  playedAt: string;
  createdAt: string;
  expiresAt: string;
  ranking: Entry[];
  /** 同じ放送で公開した曲（自分を含む。プレイした順）。デモや古い結果にはない */
  broadcast?: { id: string; title: string; playedAt: string }[];
}

const $ = (id: string) => document.getElementById(id)!;
const RATING_LABEL: Record<string, string> = { Great: "Great!", Good: "Good!", Skip: "スキップ", None: "外れ" };

/** 歌詞の場所。打った言葉は公開しないので、何行目・何語目かで示す */
function place(v: Verdict): string {
  if (v.line === null) return "";
  const at = v.word === null ? `${v.line + 1} 行目` : `${v.line + 1} 行目の ${v.word + 1} 語目`;
  if (v.rating === "Skip") return `${at}から ${v.count ?? 1} 語を飛ばした`;
  if (v.rating === "None") return `${at}を打つところ`;
  return at;
}

function formatTime(seconds: number | null): string {
  if (seconds === null) return "";
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function cell(text: string | number | null, cls = ""): HTMLTableCellElement {
  const td = document.createElement("td");
  td.textContent = text === null ? "" : String(text);
  if (cls) td.className = cls;
  return td;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "short" });
}

function showDetail(entry: Entry, row: HTMLTableRowElement, scroll = true): void {
  for (const r of document.querySelectorAll("#ranking tr")) r.removeAttribute("aria-selected");
  row.setAttribute("aria-selected", "true");
  $("detail-section").hidden = false;
  $("detail-title").textContent = `${entry.name} さんの判定`;
  const count = (r: string) => entry.results.filter((x) => x.rating === r).length;
  const skipped = entry.results.filter((x) => x.rating === "Skip").reduce((n, x) => n + (x.count ?? 1), 0);
  $("detail-summary").textContent =
    `${entry.rank ?? "-"} 位・${entry.score} 点（Great ${count("Great")}・Good ${count("Good")}・飛ばした語 ${skipped}・外れ ${count("None")}）`;
  $("detail").replaceChildren(
    ...entry.results.map((r) => {
      const tr = document.createElement("tr");
      tr.className = `rating-${r.rating.toLowerCase()}`;
      tr.append(cell(r.no, "num"), cell(RATING_LABEL[r.rating] ?? r.rating), cell(place(r)), cell(formatTime(r.time), "num"));
      return tr;
    }),
  );
  // X にポストする文（打った言葉は入れない）。デモの見本は公開していないので出さない
  const share = $("share-x") as HTMLAnchorElement;
  share.hidden = isDemo;
  if (!isDemo) {
    const title = current?.title.trim();
    const text = `${title ? `「${title}」で ` : ""}${entry.rank ?? "-"} 位・${entry.score} 点でした！ #ニコ生タイピング`;
    share.href = `https://x.com/intent/post?${new URLSearchParams({ text, url: location.href })}`;
  }
  if (scroll) $("detail-section").scrollIntoView({ behavior: "smooth", block: "start" });
}

/** 名前の比べ方：全角・半角、大文字・小文字、ひらがな・カタカナを区別しない */
export function normalizeName(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/g, "");
}

/** 名前で絞り込む。1 人に絞れたら、その人の判定を出す */
function filterByName(query: string): void {
  const q = normalizeName(query);
  const rows = [...document.querySelectorAll<HTMLTableRowElement>("#ranking tr")];
  let shown = 0;
  let lastHit = -1;
  rows.forEach((tr, i) => {
    const hit = q === "" || normalizeName(current!.ranking[i].name).includes(q);
    tr.hidden = !hit;
    if (hit) {
      shown++;
      lastHit = i;
    }
  });
  $("search-count").textContent = q === "" ? "" : shown === 0 ? "見つかりません" : `${shown} 人`;
  if (q !== "" && shown === 1 && lastHit >= 0) {
    showDetail(current!.ranking[lastHit], rows[lastHit], false);
  }
}

let current: Results | null = null;
let isDemo = false;

/** デモの見本（/play/r/demo）。結果はサーバーではなく、このブラウザに置いたものを読む（src/demo.ts） */
const DEMO_ID = "demo";
const DEMO_RESULTS_KEY = "namatyping.demo-results";

async function load(id: string): Promise<Results | string> {
  if (id === DEMO_ID) {
    try {
      const saved = localStorage.getItem(DEMO_RESULTS_KEY);
      if (saved) return JSON.parse(saved) as Results;
    } catch {
      // 読めなければ下の案内を出す
    }
    return "デモの採点結果がありません。ニコ生タイピングの「デモ」を最後まで進め、「採点結果」から開いてください。";
  }
  const res = await fetch(`/play/api/results/${encodeURIComponent(id)}`).catch(() => null);
  if (!res || !res.ok) {
    const body = res ? ((await res.json().catch(() => ({}))) as { error?: string }) : {};
    return body.error ?? "採点結果を読み込めませんでした。";
  }
  return (await res.json()) as Results;
}

async function main(): Promise<void> {
  const id = location.pathname.split("/").pop() ?? "";
  const data = await load(id);
  if (typeof data === "string") {
    $("message").textContent = data;
    return;
  }
  current = data;
  isDemo = id === DEMO_ID;
  const search = $("name-search") as HTMLInputElement;
  search.addEventListener("input", () => filterByName(search.value));
  if (id === DEMO_ID) {
    $("demo-banner").hidden = false;
    $("expiry-note").hidden = true;
  }
  document.title = data.title ? `「${data.title}」の採点結果 - ニコ生タイピング` : "採点結果 - ニコ生タイピング";
  $("title").textContent = data.title ? `♪ ${data.title}` : "採点結果";
  $("meta").textContent = `${formatDate(data.playedAt)}・参加 ${data.ranking.length} 人`;
  renderBroadcast(id, data.broadcast ?? []);
  $("ranking-section").hidden = false;
  $("ranking").replaceChildren(
    ...data.ranking.map((e) => {
      const tr = document.createElement("tr");
      const nameCell = document.createElement("td");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = e.name;
      button.addEventListener("click", () => showDetail(e, tr));
      nameCell.append(button);
      tr.append(cell(e.rank === null ? "" : `${e.rank} 位`), nameCell, cell(e.score, "num"), cell(e.previousRank, "num"), cell(e.totalScore, "num"));
      // 1〜3 位のカップと、前回順位と比べた上がり下がり
      const cup = cupSvg(e.rank);
      if (cup) tr.cells[0].prepend(cup);
      const change = rankChangeElement(e.rank, e.previousRank);
      if (change) tr.cells[3].append(" ", change);
      return tr;
    }),
  );
}

/** 同じ放送で公開したほかの曲へのリンク。2 曲以上あるときだけ出す */
function renderBroadcast(id: string, songs: NonNullable<Results["broadcast"]>): void {
  if (songs.length < 2) return;
  $("broadcast-section").hidden = false;
  $("broadcast-songs").replaceChildren(
    ...songs.map((s) => {
      const li = document.createElement("li");
      const time = document.createElement("span");
      time.className = "broadcast-time";
      time.textContent = new Date(s.playedAt).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
      const title = s.title || "（曲名なし）";
      if (s.id === id) {
        const cur = document.createElement("strong");
        cur.textContent = title;
        cur.setAttribute("aria-current", "page");
        li.append(time, cur);
      } else {
        const a = document.createElement("a");
        a.href = `/play/r/${encodeURIComponent(s.id)}`;
        a.textContent = title;
        li.append(time, a);
      }
      return li;
    }),
  );
  setupBroadcastTotal(id);
}

// ---- この放送の合計ランキング ----

/** 表示中の合計ランキング（名前で探すのに使う） */
let broadcastShown: { songs: BroadcastSongResult[]; rows: BroadcastTotalRow[] } | null = null;
/** すべての曲を読めたときだけ取っておく。欠けていたら、次に開くときに読み直す */
let broadcastComplete = false;

function setupBroadcastTotal(currentId: string): void {
  const btn = $("broadcast-total-btn") as HTMLButtonElement;
  const totalSection = $("broadcast-total-section");
  const rankingSection = $("ranking-section");
  const detailSection = $("detail-section");
  const search = $("broadcast-name-search") as HTMLInputElement;

  const setTotalVisible = (show: boolean) => {
    btn.setAttribute("aria-pressed", String(show));
    btn.textContent = show ? "この曲のランキングに戻る" : "この放送の合計ランキング";
    totalSection.hidden = !show;
    rankingSection.hidden = show;
    if (show) detailSection.hidden = true;
  };

  search.addEventListener("input", () => {
    if (!broadcastShown) return;
    const q = normalizeName(search.value);
    const rows = [...document.querySelectorAll<HTMLTableRowElement>("#broadcast-total-body tr")];
    let shown = 0;
    rows.forEach((tr, i) => {
      const hit = q === "" || normalizeName(broadcastShown!.rows[i].name).includes(q);
      tr.hidden = !hit;
      if (hit) shown++;
    });
    $("broadcast-search-count").textContent = q === "" ? "" : shown === 0 ? "見つかりません" : `${shown} 人`;
  });

  btn.addEventListener("click", async () => {
    if (!totalSection.hidden) {
      setTotalVisible(false);
      return;
    }
    if (!broadcastComplete) {
      btn.disabled = true;
      btn.textContent = "読み込み中…";
      const data = await fetchBroadcastRanking(currentId);
      btn.disabled = false;
      if (typeof data === "string") {
        $("message").textContent = data;
        btn.textContent = "この放送の合計ランキング";
        return;
      }
      $("message").textContent = "";
      const rows = aggregateBroadcastRanking(data.songs);
      broadcastShown = { songs: data.songs, rows };
      broadcastComplete = data.missing === 0;
      search.value = "";
      $("broadcast-search-count").textContent = "";
      renderBroadcastTotal(data.songs, rows, data.missing);
    }
    setTotalVisible(true);
  });
}

/** 同じ放送の各曲の名前と点数を、サーバーでまとめたものを読む。読めなければ、出すメッセージを返す */
async function fetchBroadcastRanking(id: string): Promise<BroadcastRankingResponse | string> {
  const fallback = "この放送の合計ランキングを読み込めませんでした。もう一度お試しください。";
  const res = await fetch(`/play/api/results/${encodeURIComponent(id)}/broadcast`).catch(() => null);
  if (!res || !res.ok) {
    const body = res ? ((await res.json().catch(() => ({}))) as { error?: string }) : {};
    return body.error ?? fallback;
  }
  const data = (await res.json().catch(() => null)) as BroadcastRankingResponse | null;
  if (!data || !Array.isArray(data.songs)) return fallback;
  return { songs: data.songs, missing: Number.isSafeInteger(data.missing) ? data.missing : 0 };
}

function renderBroadcastTotal(songs: BroadcastSongResult[], rows: BroadcastTotalRow[], missing: number): void {
  $("broadcast-total-title").textContent = `この放送の合計ランキング（名前ごと・${songs.length} 曲）`;
  $("broadcast-total-meta").textContent =
    rows.length === 0
      ? `${broadcastSummary(songs.length, missing)}・合計に入る参加者がいません`
      : `${broadcastSummary(songs.length, missing)}・参加 ${rows.length} 人・各曲 1000 点満点の合計`;
  const headRow = document.createElement("tr");
  for (const [label, cls] of [["順位", ""], ["名前", ""], ["合計", "num"], ["曲数", "num"]]) {
    const th = document.createElement("th");
    th.textContent = label;
    if (cls) th.className = cls;
    headRow.append(th);
  }
  songs.forEach((s, i) => {
    const title = s.title || "（曲名なし）";
    const th = document.createElement("th");
    th.className = "num song-col";
    th.textContent = `${i + 1}. ${title}`;
    th.title = title;
    headRow.append(th);
  });
  $("broadcast-total-head").replaceChildren(headRow);

  const shareWrap = $("broadcast-share-wrap");
  shareWrap.hidden = true;
  const share = $("broadcast-share-x") as HTMLAnchorElement;
  $("broadcast-total-body").replaceChildren(
    ...rows.map((r) => {
      const tr = document.createElement("tr");
      const nameCell = document.createElement("td");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = r.name;
      button.addEventListener("click", () => {
        for (const row of document.querySelectorAll("#broadcast-total-body tr")) row.removeAttribute("aria-selected");
        tr.setAttribute("aria-selected", "true");
        shareWrap.hidden = isDemo;
        if (!isDemo) {
          const text = `この放送（${songs.length} 曲）の合計ランキングで ${r.rank} 位・${r.total} 点でした！ #ニコ生タイピング`;
          share.href = `https://x.com/intent/post?${new URLSearchParams({ text, url: location.href })}`;
        }
      });
      nameCell.append(button);
      tr.append(cell(`${r.rank} 位`), nameCell, cell(r.total, "num"), cell(r.songs, "num"));
      for (const sc of r.scores) tr.append(cell(sc === null ? "—" : sc, "num"));
      const cup = cupSvg(r.rank);
      if (cup) tr.cells[0].prepend(cup);
      return tr;
    }),
  );
}

void main();

startAnalytics();
