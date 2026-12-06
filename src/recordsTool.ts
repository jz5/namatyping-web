/**
 * 採点・記録ツール（play/records.html。Web 版で追加）
 *
 * 配信ごとの採点結果：1 曲ごとの採点結果の控え（src/plays.ts）を、配信（番組）ごとに並べる。
 *   1 曲を選ぶとその曲の採点結果、2 曲以上を選ぶと参加者ごとの合計のランキング。
 *   配信をまたいで選べるので、枠を取り直したときなども合わせて数えられる。
 *   ダウンロードした採点結果のファイルを開くと、このブラウザの控えに取り込む。
 * 曲ごとの記録：曲ごとの点数の記録（src/records.ts）を見る。
 */
import { applyIcons } from "./icons";
import { DEMO_PROGRAM, groupByBroadcast, indexedDbPlays, parsePlaysFile, playsFile, sheetText, toTsv, totals, type Broadcast, type PlayLog } from "./plays";
import {
  exportRecords,
  indexedDbRecords,
  matchesPlayerQuery,
  mergeRecords,
  parseRecordsFile,
  summarizePlayers,
  type PlayerSummary,
  type SongRecord,
} from "./records";
import { stars } from "./core/songInfo";
import { startAnalytics } from "./analytics";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const store = indexedDbPlays();
const recordStore = indexedDbRecords();
let all: PlayLog[] = [];
const selected = new Set<string>();
/** 今の表（コピー・CSV 用）。1 行目は見出し */
let table: (string | number | null)[][] = [];
let tableName = "";

applyIcons(document.body);

// ---- タブ ----
const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
function selectTab(tab: HTMLButtonElement): void {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute("aria-controls")!).hidden = !on;
  }
  if (tab.id === "tab-songs" || tab.id === "tab-players") void loadSongs();
}
for (const t of tabs) t.addEventListener("click", () => selectTab(t));
document.querySelector('[role="tablist"]')!.addEventListener("keydown", (e) => {
  const ev = e as KeyboardEvent;
  const i = tabs.indexOf(document.activeElement as HTMLButtonElement);
  const d = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
  if (i < 0 || d === 0) return;
  const next = tabs[(i + d + tabs.length) % tabs.length];
  selectTab(next);
  next.focus();
});

// ---- 表示の小物 ----
const dateFmt = new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" });
const timeFmt = new Intl.DateTimeFormat("ja-JP", { hour: "2-digit", minute: "2-digit" });
const fmtDate = (iso: string) => dateFmt.format(new Date(iso));
const fmtTime = (iso: string) => timeFmt.format(new Date(iso));
const fmtDateTime = (iso: string) => `${fmtDate(iso)} ${fmtTime(iso)}`;

function broadcastLabel(b: Broadcast): string {
  if (b.programId === DEMO_PROGRAM) return "デモ";
  if (b.programId) return b.programTitle ? `${b.programTitle}（${b.programId}）` : b.programId;
  return "番組なし";
}

let statusTimer: number | undefined;
function status(message: string, isError = false): void {
  const s = $("status");
  s.textContent = message;
  s.classList.toggle("error", isError);
  clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => (s.textContent = ""), isError ? 8000 : 3000);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

// ---- 配信と曲の一覧 ----

async function reload(): Promise<void> {
  try {
    all = await store.all();
  } catch (e) {
    status(`控えを読めませんでした（${e instanceof Error ? e.message : String(e)}）`, true);
    all = [];
  }
  const ids = new Set(all.map((p) => p.id));
  for (const id of [...selected]) if (!ids.has(id)) selected.delete(id);
  renderList();
  renderView();
}

function renderList(): void {
  const groups = groupByBroadcast(all);
  $("plays-empty").hidden = groups.length > 0;
  $("broadcasts").replaceChildren(
    ...groups.map((b) => {
      const ids = b.plays.map((p) => p.id);
      const n = ids.filter((id) => selected.has(id)).length;
      const box = el("input", { type: "checkbox", checked: n === ids.length, indeterminate: n > 0 && n < ids.length });
      box.setAttribute("aria-label", `${broadcastLabel(b)} の曲をすべて選ぶ`);
      box.addEventListener("change", () => {
        for (const id of ids) box.checked ? selected.add(id) : selected.delete(id);
        renderList();
        renderView();
      });
      const first = b.plays[0].startedAt;
      const last = b.plays[b.plays.length - 1].startedAt;
      const head = el(
        "label",
        { className: "bc-head" },
        box,
        el("span", { className: "bc-text" }, el("strong", {}, broadcastLabel(b)), el("small", {}, `${fmtDate(first)} ${fmtTime(first)}〜${fmtTime(last)}・${b.plays.length} 曲`)),
      );
      const songs = el(
        "ol",
        { className: "bc-plays" },
        ...b.plays.map((p) => {
          const c = el("input", { type: "checkbox", checked: selected.has(p.id) });
          c.addEventListener("change", () => {
            c.checked ? selected.add(p.id) : selected.delete(p.id);
            renderList();
            renderView();
          });
          return el(
            "li",
            {},
            el(
              "label",
              { title: `${p.title || "（曲名なし）"}\n${fmtDateTime(p.startedAt)}・${p.results.length} 人` },
              c,
              el("span", { className: "p-time" }, fmtTime(p.startedAt)),
              el("span", { className: "p-title" }, p.title || "（曲名なし）"),
              el("span", { className: "p-meta" }, `${p.level ? `★${p.level}・` : ""}${p.results.length}人`),
            ),
          );
        }),
      );
      return el("li", { className: "bc" }, head, songs);
    }),
  );
  const sel = all.filter((p) => selected.has(p.id));
  $("selection-info").textContent = sel.length === 0 ? "" : `${sel.length} 曲を選択中`;
  $<HTMLButtonElement>("export-selected").disabled = sel.length === 0;
  $<HTMLButtonElement>("delete-selected").disabled = sel.length === 0;
}

// ---- 右の表 ----

function renderView(): void {
  const sel = all.filter((p) => selected.has(p.id)).sort((a, b) => (a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : 0));
  const t = $<HTMLTableElement>("view-table");
  if (sel.length === 0) {
    $("view-title").textContent = "曲を選んでください";
    $("view-sub").textContent =
      "左で配信や曲を選ぶと、ここに採点結果を出します。2 曲以上選ぶと、参加者ごとの合計点数のランキングになります（何回かの配信を合わせることもできます）。";
    t.replaceChildren();
    setTable([], "");
    return;
  }
  if (sel.length === 1) {
    const p = sel[0];
    $("view-title").textContent = p.title || "（曲名なし）";
    const parts = [fmtDateTime(p.startedAt)];
    const b = groupByBroadcast([p])[0];
    parts.push(broadcastLabel(b));
    if (p.level) parts.push(`難易度 ${stars(p.level)}`);
    parts.push(`${p.results.length} 人`);
    $("view-sub").textContent = parts.join("・");
    const rows: (string | number | null)[][] = [
      ["順位", "点数", "名前", "Great", "Good", "Skip", "判定なし", "ユーザー ID"],
      ...[...p.results]
        .sort((x, y) => (x.rank ?? Infinity) - (y.rank ?? Infinity))
        .map((r) => [r.rank, r.score, r.name, r.great, r.good, r.skip, r.none, r.userId]),
    ];
    renderTable(t, rows, { numeric: [0, 1, 3, 4, 5, 6], muted: [7], rankCol: 0 });
    setTable(rows, `${p.title || "曲名なし"}`);
    return;
  }
  const broadcasts = new Set(sel.map((p) => p.programId || `local-${fmtDate(p.startedAt)}`)).size;
  $("view-title").textContent = `${sel.length} 曲の合計${broadcasts > 1 ? `（${broadcasts} 回の配信）` : ""}`;
  $("view-sub").textContent = `${fmtDateTime(sel[0].startedAt)} 〜 ${fmtDateTime(sel[sel.length - 1].startedAt)}・点数は各曲 1000 点満点の合計`;
  const rows: (string | number | null)[][] = [
    ["順位", "合計", "名前", "曲数", ...sel.map((p, i) => `${i + 1}. ${p.title || "曲名なし"}`), "ユーザー ID"],
    ...totals(sel).map((r) => [r.rank, r.total, r.name, r.songs, ...r.scores, r.userId]),
  ];
  const songCols = sel.map((_, i) => 4 + i);
  renderTable(t, rows, { numeric: [0, 1, 3, ...songCols], muted: [4 + sel.length], rankCol: 0, songCols, songTitles: sel.map((p) => p.title) });
  setTable(rows, `合計-${sel.length}曲`);
}

function renderTable(
  t: HTMLTableElement,
  rows: (string | number | null)[][],
  opt: { numeric: number[]; muted: number[]; rankCol?: number; songCols?: number[]; songTitles?: string[] },
): void {
  const [head, ...body] = rows;
  const thead = el(
    "thead",
    {},
    el(
      "tr",
      {},
      ...head.map((h, i) => {
        const th = el("th", { scope: "col" }, String(h));
        if (opt.numeric.includes(i)) th.classList.add("num");
        const k = opt.songCols?.indexOf(i) ?? -1;
        if (k >= 0) {
          th.classList.add("song-col");
          th.title = opt.songTitles?.[k] || "曲名なし";
        }
        return th;
      }),
    ),
  );
  const tbody = el(
    "tbody",
    {},
    ...body.map((r) =>
      el(
        "tr",
        {},
        ...r.map((v, i) => {
          const td = el("td", {}, v === null ? "" : String(v));
          if (opt.numeric.includes(i)) td.classList.add("num");
          if (opt.muted.includes(i)) td.classList.add("muted");
          if (i === opt.rankCol && typeof v === "number" && v <= 3) td.classList.add("top", `top${v}`);
          if (opt.songCols?.includes(i) && v === null) td.textContent = "—";
          return td;
        }),
      ),
    ),
  );
  t.replaceChildren(thead, tbody);
}

function setTable(rows: (string | number | null)[][], name: string): void {
  table = rows;
  tableName = name;
  $<HTMLButtonElement>("copy-table").disabled = rows.length < 2;
  $<HTMLButtonElement>("save-csv").disabled = rows.length < 2;
}

$("copy-table").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(toTsv(table));
    status("表をコピーしました。表計算ソフトに貼り付けられます");
  } catch {
    status("クリップボードへのコピーに失敗しました", true);
  }
});

$("save-csv").addEventListener("click", () => {
  const csv = table.map((r) => r.map((v) => csvCell(v)).join(",")).join("\r\n") + "\r\n";
  // Excel で文字化けしないよう、先頭に BOM を付ける
  download(new Blob(["﻿", csv], { type: "text/csv" }), `namatyping-${safeName(tableName)}.csv`);
});

function csvCell(v: string | number | null): string {
  const s = sheetText(v);
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function safeName(s: string): string {
  return s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 40);
}

function download(blob: Blob, name: string): void {
  const a = el("a", { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ---- 書き出す・消す ----

$("export-selected").addEventListener("click", () => {
  const sel = all.filter((p) => selected.has(p.id));
  if (sel.length === 0) return;
  const now = new Date();
  const data = playsFile(sel, now.toISOString());
  download(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }), `namatyping-plays-${now.toISOString().slice(0, 10)}-${sel.length}曲.json`);
});

$("delete-selected").addEventListener("click", async () => {
  const ids = [...selected];
  if (ids.length === 0) return;
  if (!confirm(`選んだ ${ids.length} 曲の採点結果を、このブラウザから消しますか？\n消すと元に戻せません。残しておきたいときは、先に「書き出す」でファイルにしてください。`)) return;
  await store.delete(ids);
  selected.clear();
  status(`${ids.length} 曲の採点結果を消しました`);
  await reload();
});

// ---- ファイルを開く（取り込む） ----

const input = $<HTMLInputElement>("open-files-input");
$("open-files").addEventListener("click", () => input.click());
input.addEventListener("change", () => {
  void importFiles([...(input.files ?? [])]);
  input.value = "";
});
document.addEventListener("dragover", (e) => {
  if (e.dataTransfer?.types.includes("Files")) {
    e.preventDefault();
    document.body.classList.add("dragging");
  }
});
document.addEventListener("dragleave", (e) => {
  if (e.relatedTarget === null) document.body.classList.remove("dragging");
});
document.addEventListener("drop", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  document.body.classList.remove("dragging");
  void importFiles([...(e.dataTransfer?.files ?? [])]);
});

async function importFiles(files: File[]): Promise<void> {
  if (files.length === 0) return;
  const known = new Set(all.map((p) => p.id));
  const added: PlayLog[] = [];
  const errors: string[] = [];
  let same = 0;
  for (const f of files) {
    try {
      for (const p of parsePlaysFile(await f.text())) {
        if (known.has(p.id)) {
          same++;
          continue;
        }
        known.add(p.id);
        await store.put(p);
        added.push(p);
      }
    } catch (e) {
      errors.push(`${f.name}：${e instanceof Error ? e.message : String(e)}`);
    }
  }
  // 取り込んだ曲を選んで見せる
  if (added.length > 0) {
    selected.clear();
    for (const p of added) selected.add(p.id);
  }
  await reload();
  const msg = [
    added.length > 0 ? `${added.length} 曲を取り込みました` : "",
    same > 0 ? `${same} 曲はもう取り込んであります` : "",
    ...errors,
  ].filter(Boolean);
  status(msg.join("。"), errors.length > 0);
}

// ---- 曲ごとの記録 ----

let songs: SongRecord[] = [];
let currentSong: string | null = null;
let songTable: (string | number | null)[][] = [];
let playerSummaries: PlayerSummary[] = [];
let currentPlayer: string | null = null;
let playerTable: (string | number | null)[][] = [];

async function loadSongs(): Promise<void> {
  songs = (await recordStore.all().catch(() => [])).sort((a, b) => (a.lastPlayedAt < b.lastPlayedAt ? 1 : a.lastPlayedAt > b.lastPlayedAt ? -1 : 0));
  $("songs-empty").hidden = songs.length > 0;
  $<HTMLButtonElement>("records-export").disabled = songs.length === 0;
  playerSummaries = summarizePlayers(songs);
  renderSongs();
  renderSong();
  renderPlayers();
  renderPlayer();
}

function renderSongs(): void {
  $("songs").replaceChildren(
    ...songs.map((s) => {
      const b = el(
        "button",
        { type: "button", className: "song-item" },
        el("strong", {}, s.title || "（曲名なし）"),
        el("small", {}, `${s.plays} 回・最後 ${fmtDate(s.lastPlayedAt)}${s.best ? `・最高点 ${s.best.score}（${s.best.name}）` : ""}`),
      );
      b.setAttribute("aria-pressed", String(s.key === currentSong));
      b.addEventListener("click", () => {
        currentSong = s.key;
        renderSongs();
        renderSong();
      });
      return el("li", {}, b);
    }),
  );
}

function renderSong(): void {
  const s = songs.find((x) => x.key === currentSong);
  const t = $<HTMLTableElement>("song-table");
  if (!s) {
    currentSong = null;
    $("song-title").textContent = "曲を選んでください";
    $("song-sub").textContent = "左で曲を選ぶと、参加者ごとの自己ベスト・前回の点数・回数を出します。";
    songTable = [];
    $<HTMLButtonElement>("copy-song-table").disabled = true;
    t.replaceChildren();
    return;
  }
  $("song-title").textContent = s.title || "（曲名なし）";
  $("song-sub").textContent = `${s.plays} 回流しました・最後に流したのは ${fmtDateTime(s.lastPlayedAt)}${s.best ? `・この曲の最高点 ${s.best.score} 点（${s.best.name}、${fmtDate(s.best.at)}）` : ""}`;
  const players = Object.entries(s.players).sort(([, a], [, b]) => b.best - a.best);
  songTable = [
    ["名前", "自己ベスト", "前回", "回数", "最近の点数（新しい順）", "ユーザー ID"],
    ...players.map(([id, p]) => [p.name, p.best, p.last, p.plays, p.history.map((h) => h.score).join(" "), id]),
  ];
  renderTable(t, songTable, { numeric: [1, 2, 3], muted: [5] });
  $<HTMLButtonElement>("copy-song-table").disabled = players.length === 0;
}

$("copy-song-table").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(toTsv(songTable));
    status("表をコピーしました");
  } catch {
    status("クリップボードへのコピーに失敗しました", true);
  }
});

// 曲ごとの記録のバックアップ書き出し・読み込み
$("records-export").addEventListener("click", async () => {
  const allSongs = await recordStore.all().catch(() => []);
  if (allSongs.length === 0) return;
  const now = new Date();
  const data = exportRecords(allSongs, now.toISOString());
  download(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }), `namatyping-records-${now.toISOString().slice(0, 10)}.json`);
  status(`${allSongs.length} 曲の記録を書き出しました`);
});
$("records-import").addEventListener("click", () => $<HTMLInputElement>("records-import-input").click());
$<HTMLInputElement>("records-import-input").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    const imported = parseRecordsFile(await file.text());
    for (const song of imported) await recordStore.put(mergeRecords(await recordStore.get(song.key), song));
    await loadSongs();
    status(`${imported.length} 曲の記録を読み込みました`);
  } catch (err) {
    status(`読み込めませんでした：${err instanceof Error ? err.message : String(err)}`, true);
  }
});

// ---- 参加者ごとの戦績 ----

function renderPlayers(): void {
  const query = $<HTMLInputElement>("player-search").value;
  const filtered = playerSummaries.filter((p) => matchesPlayerQuery(p, query));
  const empty = $("players-empty");
  empty.hidden = filtered.length > 0;
  if (filtered.length === 0) {
    empty.textContent = playerSummaries.length === 0 ? "まだ記録はありません。番組に接続して曲を流すと、参加者ごとの戦績を見られます。" : "条件に合う参加者が見つかりません。";
  }
  $("players").replaceChildren(
    ...filtered.map((p) => {
      const b = el(
        "button",
        { type: "button", className: "song-item" },
        el("strong", {}, p.name),
        el("small", {}, `${p.songs} 曲・${p.totalPlays} 回・平均ベスト ${p.avgBest} 点${p.crowns > 0 ? `・最高点 ${p.crowns} 曲` : ""}`),
      );
      b.setAttribute("aria-pressed", String(p.userId === currentPlayer));
      b.addEventListener("click", () => {
        currentPlayer = p.userId;
        renderPlayers();
        renderPlayer();
      });
      return el("li", {}, b);
    }),
  );
}

function renderPlayer(): void {
  const p = playerSummaries.find((x) => x.userId === currentPlayer);
  const t = $<HTMLTableElement>("player-table");
  if (!p) {
    currentPlayer = null;
    $("player-title").textContent = "参加者を選んでください";
    $("player-sub").textContent = "左で参加者を選ぶと、これまでの参加曲・自己ベスト・前回の点数を出します。";
    playerTable = [];
    $<HTMLButtonElement>("copy-player-table").disabled = true;
    t.replaceChildren();
    return;
  }
  $("player-title").textContent = p.name;
  $("player-sub").textContent =
    `${p.songs} 曲・延べ ${p.totalPlays} 回・平均自己ベスト ${p.avgBest} 点${p.crowns > 0 ? `・この曲の最高点 ${p.crowns} 曲` : ""}（ID: ${p.userId}）`;
  playerTable = [
    ["曲名", "自己ベスト", "前回", "回数", "最高点", "最近の点数（新しい順）"],
    ...p.entries.map((e) => [e.title || "（曲名なし）", e.best, e.last, e.plays, e.isSongBest ? "★" : "", e.history.map((h) => h.score).join(" ")]),
  ];
  renderTable(t, playerTable, { numeric: [1, 2, 3], muted: [5] });
  $<HTMLButtonElement>("copy-player-table").disabled = p.entries.length === 0;
}

$<HTMLInputElement>("player-search").addEventListener("input", () => renderPlayers());
$("copy-player-table").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(toTsv(playerTable));
    status("表をコピーしました");
  } catch {
    status("クリップボードへのコピーに失敗しました", true);
  }
});

// ---- はじめ ----

void (async () => {
  await reload();
  // いちばん新しい配信の曲を選んでおく
  const latest = groupByBroadcast(all)[0];
  if (latest) {
    for (const p of latest.plays) selected.add(p.id);
    renderList();
    renderView();
  }
})();

// 本体のタブで曲を流して控えや記録が増えたら、このタブに戻ってきたときに読み直す
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  void reload();
  if ($("tab-songs").getAttribute("aria-selected") === "true" || $("tab-players").getAttribute("aria-selected") === "true") void loadSongs();
});

startAnalytics();
