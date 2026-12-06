/**
 * 公開した採点結果のページ（/play/r/<ID>）
 *
 * 結果は /play/api/results/<ID> から読む。名前などは参加者が入れた文字なので、必ず textContent で出す。
 */
import "./results.css";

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

function showDetail(entry: Entry, row: HTMLTableRowElement): void {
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
  $("detail-section").scrollIntoView({ behavior: "smooth", block: "start" });
}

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
  if (id === DEMO_ID) {
    $("demo-banner").hidden = false;
    $("expiry-note").hidden = true;
  }
  document.title = `${data.title} の採点結果 - ニコ生タイピング`;
  $("title").textContent = data.title ? `♪ ${data.title}` : "採点結果";
  $("meta").textContent = `${formatDate(data.playedAt)}・参加 ${data.ranking.length} 人`;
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
      return tr;
    }),
  );
}

void main();
