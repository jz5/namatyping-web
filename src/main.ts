/**
 * ニコ生タイピング Web 版のメイン画面（Windows 版 ScreenWindow の移植）
 */
import "./style.css";
import "./screen.css";
import { fetchMe, logout, startLogin } from "./auth";
import { BroadcastWindow, pipSupported, type BroadcastKind } from "./broadcast";
import { ControlPanel } from "./controlPanel";
import { applyIcons } from "./icons";
import { sourceFromDirectory, sourceFromFiles, readText, type FileSource } from "./core/files";
import { APP_TITLE, ChatSource, Game, Rating, type User } from "./core/game";
import { findCandidates, loadLyrics, readLyricsFiles, type Lyrics } from "./core/lyrics";
import { loadSettings, parseSize, saveSettings, SINGLE_PLAY_FONT_SIZES, type Settings } from "./core/settings";
import { formatTime, linesWithoutBlank } from "./core/text";
import { CommentReceiver, CommentSource, fetchProgram, fetchWebSocketUrl, NicoliveError } from "./nicolive";
import { MediaPlayer } from "./player";
import { Screen } from "./screen";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

applyIcons(document);

// ---- 状態 ----

const game = new Game(loadSettings());
const screen = new Screen(game);
const player = new MediaPlayer(screen.video);
game.player = player;
player.volume = game.settings.volume;

const stage = $("stage");
const screenHome = $("screen-home");
screen.mount(screenHome);
/** 画面を移す。移した先で再生を再開できなければ、クリックで再開してもらう */
function mountScreen(container: HTMLElement): void {
  void player
    .keepStateDuring(() => screen.mount(container))
    .then((ok) => {
      if (ok) return;
      game.setStatus("再生を再開できませんでした。配信用の画面をクリックすると再開します");
      container.ownerDocument.addEventListener("click", () => void player.resume().catch(() => {}), { once: true });
    });
}
const broadcast = new BroadcastWindow(screen, screenHome, mountScreen, (open) => {
  stage.classList.toggle("popped", open);
  renderButtons();
});

let receiver: CommentReceiver | null = null;
let connectedProgram = ""; // 接続中の番組 ID（表示用）
let connecting = false;
let loggedIn = false;
let injectedNo = -1; // 入力したコメントの番号（負の数で減らしていく）

game.on("settings", () => {
  saveSettings(game.settings);
  broadcast.fit();
  renderSettings();
});
game.on("state", renderButtons);
game.on("status", () => ($("status").textContent = game.statusMessage));
game.on("lyrics", () => {
  const title = game.lyricTitle || APP_TITLE;
  document.title = game.lyricTitle ? `${game.lyricTitle} - ${APP_TITLE}` : `${APP_TITLE} Web 版`;
  broadcast.setTitle(title);
});

// 配信用ウィンドウが前面のとき、このページのタイマーは間引かれることがあるので、両方から進める
setInterval(() => game.tick(), 100);
setInterval(() => ($("time").textContent = `${formatTime(player.position)} / ${formatTime(player.duration)}`), 250);

// ---- 番組への接続 ----

const liveIdInput = $<HTMLInputElement>("live-id");
liveIdInput.value = game.settings.liveProgramId;
liveIdInput.addEventListener("input", () => {
  game.updateSettings({ liveProgramId: liveIdInput.value.trim() });
  renderButtons();
});
liveIdInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !$<HTMLButtonElement>("connect").disabled) void connect();
});

/** 入力（番組 ID または URL）から番組 ID を取り出す。Windows 版は lv のみ。Web 版はチャンネル・コミュニティも受け付ける */
function extractProgramId(text: string): string | null {
  return /(lv\d+|ch\d+|co\d+|user\/\d+)/.exec(text)?.[1] ?? null;
}

async function connect(): Promise<void> {
  disconnect(false);
  const id = extractProgramId(liveIdInput.value);
  if (!id) {
    game.setStatus("番組 ID（lv から始まる番号）または番組の URL を入力してください");
    return;
  }
  connecting = true;
  renderButtons();
  try {
    game.setStatus(`接続しています: ${id}`);
    const program = await fetchProgram(id);
    const lv = program.programId || id;
    if (program.status && program.status !== "ON_AIR") throw new NicoliveError("", "PROGRAM_ENDED");
    let url: string;
    if (loggedIn) {
      url = await fetchWebSocketUrl(lv);
    } else if (program.webSocketUrl) {
      // 未ログイン時の予備の経路（視聴ページの接続先）
      url = program.webSocketUrl;
    } else {
      throw new NicoliveError("ログインしてください", "");
    }
    const r = new CommentReceiver({
      onComment: (c) =>
        game.receiveComment({
          no: c.no,
          userId: c.userId,
          content: c.content,
          source:
            c.source === CommentSource.Broadcaster
              ? ChatSource.Broadcaster
              : c.source === CommentSource.Operator
                ? ChatSource.Operator
                : ChatSource.General,
        }),
      onLog: (m) => console.debug("[nicolive]", m),
      onStats: () => {},
      onConnectionChange: (connected) => {
        game.setConnected(connected);
        if (connected) {
          connectedProgram = lv;
          game.setStatus(`接続しました: ${lv}`);
        } else if (receiver === r) {
          receiver = null;
          game.setStatus("切断しました");
          renderButtons();
        }
      },
    });
    r.broadcasterId = program.broadcasterId ?? "";
    receiver = r;
    await r.start(url);
    game.recommendDisablingCommentFilter();
  } catch (e) {
    receiver?.stop();
    receiver = null;
    const code = e instanceof NicoliveError ? e.code : "";
    if (code === "PROGRAM_NOT_BEGUN" || code === "PROGRAM_ENDED") game.setStatus(`「${id}」は現在配信中ではありません。`);
    else if (code !== "") game.setStatus(code);
    else game.setStatus(e instanceof Error ? e.message : String(e));
  } finally {
    connecting = false;
    renderButtons();
  }
}

function disconnect(showMessage = true): void {
  if (!receiver) return;
  const r = receiver;
  receiver = null;
  r.stop();
  game.setConnected(false);
  if (showMessage) game.setStatus("切断しました");
  renderButtons();
}

$("connect").addEventListener("click", () => void connect());
$("disconnect").addEventListener("click", () => disconnect());

// ---- ログイン ----

async function renderAuth(): Promise<void> {
  try {
    const me = await fetchMe();
    loggedIn = me.loggedIn;
    $("account-status").textContent = me.loggedIn ? `ログイン中（${me.userId}）` : "未ログイン";
  } catch {
    loggedIn = false;
    $("account-status").textContent = "ログイン状態を確認できません";
  } finally {
    $("account-status").hidden = !loggedIn;
    $("login").hidden = loggedIn;
    $("logout").hidden = !loggedIn;
  }
}
$("login").addEventListener("click", startLogin);
$("logout").addEventListener("click", async () => {
  await logout();
  await renderAuth();
});
{
  const err = new URLSearchParams(location.search).get("error");
  if (err) {
    game.setStatus("ログインに失敗しました");
    history.replaceState(null, "", location.pathname);
  }
}
void renderAuth();

// ---- 曲の読み込み ----

async function openFolder(): Promise<void> {
  const w = window as Window & { showDirectoryPicker?: (o?: object) => Promise<FileSystemDirectoryHandle> };
  if (w.showDirectoryPicker) {
    let dir: FileSystemDirectoryHandle;
    try {
      dir = await w.showDirectoryPicker({ id: "namatyping-songs" });
    } catch {
      return; // キャンセル
    }
    await openSource(await sourceFromDirectory(dir));
  } else {
    $<HTMLInputElement>("folder-input").click();
  }
}

$<HTMLInputElement>("folder-input").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = "";
  if (files.length > 0) await openSource(sourceFromFiles(files));
});
$<HTMLInputElement>("files-input").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = "";
  if (files.length > 0) await openSource(sourceFromFiles(files));
});

async function openSource(source: FileSource): Promise<void> {
  if (game.playing) return;
  const candidates = await findCandidates(source);
  if (candidates.length === 0) {
    game.setStatus("XML または LRC ファイルがありません");
    return;
  }
  const name = candidates.length === 1 ? candidates[0] : await chooseCandidate(candidates);
  if (!name) return;
  const { lyrics, message } = await loadLyrics(source, name);
  if (message) game.setStatus(message);
  if (!lyrics) return;
  await applyLyrics(lyrics);
  if (!message) game.setStatus(`読み込みました: ${lyrics.title}`);
}

async function applyLyrics(lyrics: Lyrics): Promise<void> {
  const media = await lyrics.source.get((lyrics.videoFile ?? lyrics.soundFile)!);
  const image = lyrics.imageFile ? await lyrics.source.get(lyrics.imageFile) : null;
  if (!media) {
    game.setStatus("動画またはサウンドファイルを読み込めません");
    return;
  }
  game.load(lyrics);
  screen.setImage(image);
  mediaName = media.name;
  mediaIsVideo = !!lyrics.videoFile;
  player.load(media, mediaIsVideo);
  player.speed = Number($<HTMLInputElement>("speed").value);
  player.pause();
  player.seek(0);
  renderButtons();
}

let mediaName = "";
let mediaIsVideo = false;
screen.video.addEventListener("error", () => {
  if (!mediaName) return;
  const type = mediaIsVideo ? "動画" : "音声";
  game.setStatus(
    `「${mediaName}」はこのブラウザで再生できない${type}ファイルです。WMV・WMA などは MP4・MP3 に変換してください。`,
  );
});
screen.video.addEventListener("loadedmetadata", renderButtons);

/** 読み込む候補が複数あるときに選んでもらう */
function chooseCandidate(names: string[]): Promise<string | null> {
  const dialog = $<HTMLDialogElement>("choose-dialog");
  const list = $("choose-list");
  list.replaceChildren(
    ...names.map((n) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = n;
      b.addEventListener("click", () => dialog.close(n));
      return b;
    }),
  );
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener("close", () => resolve(dialog.returnValue || null), { once: true }));
}

// ドラッグ＆ドロップ（フォルダ、またはファイル一式）
document.addEventListener("dragover", (e) => {
  if (e.dataTransfer?.types.includes("Files")) {
    e.preventDefault();
    document.body.classList.add("dragging");
  }
});
document.addEventListener("dragleave", (e) => {
  if (e.relatedTarget === null) document.body.classList.remove("dragging");
});
document.addEventListener("drop", async (e) => {
  e.preventDefault();
  document.body.classList.remove("dragging");
  const items = [...(e.dataTransfer?.items ?? [])].filter((i) => i.kind === "file");
  // フォルダを落とした場合
  const handles = await Promise.all(
    items.map((i) =>
      "getAsFileSystemHandle" in i
        ? (i as DataTransferItem & { getAsFileSystemHandle(): Promise<FileSystemHandle | null> }).getAsFileSystemHandle()
        : Promise.resolve(null),
    ),
  );
  const dir = handles.find((h) => h?.kind === "directory") as FileSystemDirectoryHandle | undefined;
  if (dir) {
    await openSource(await sourceFromDirectory(dir));
    return;
  }
  const entries = items.map((i) => i.webkitGetAsEntry?.()).filter((x): x is FileSystemEntry => !!x);
  const dirEntry = entries.find((x) => x.isDirectory) as FileSystemDirectoryEntry | undefined;
  if (dirEntry) {
    await openSource(sourceFromFiles(await readDirectoryEntry(dirEntry), dirEntry.name));
    return;
  }
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length > 0) await openSource(sourceFromFiles(files));
});

/** フォルダの直下のファイルを読む（File System Access API がないブラウザ向け） */
function readDirectoryEntry(dir: FileSystemDirectoryEntry): Promise<File[]> {
  return new Promise((resolve) => {
    const reader = dir.createReader();
    const all: FileSystemEntry[] = [];
    const next = () =>
      reader.readEntries(async (batch) => {
        if (batch.length > 0) {
          all.push(...batch);
          next();
          return;
        }
        const files = await Promise.all(
          all.filter((x) => x.isFile).map((x) => new Promise<File>((r, j) => (x as FileSystemFileEntry).file(r, j))),
        );
        resolve(files);
      });
    next();
  });
}

$("open").addEventListener("click", () => void openFolder());
$("open-files").addEventListener("click", () => $<HTMLInputElement>("files-input").click());

// ---- 開始・終了 ----

$("play").addEventListener("click", () => {
  game.play();
  screen.root.focus();
});
$("stop").addEventListener("click", () => game.stop());

const volume = $<HTMLInputElement>("volume");
volume.value = String(Math.round(game.settings.volume * 100));
volume.addEventListener("input", () => {
  player.volume = Number(volume.value) / 100;
  volume.title = `${volume.value}%`;
  game.updateSettings({ volume: player.volume });
});

// ---- コメントの入力（一人プレイ・動作確認） ----

function inject(userIndex: number, userId: string, content: string): void {
  game.receiveComment({
    no: injectedNo--,
    userId,
    content,
    source: userIndex === 0 ? ChatSource.Broadcaster : ChatSource.General,
  });
}

for (const id of ["single-input", "test-input"]) {
  $<HTMLInputElement>(id).addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    const input = e.target as HTMLInputElement;
    const index = $<HTMLSelectElement>("test-user").selectedIndex;
    inject(index, String(index), input.value);
    input.value = "";
    e.preventDefault();
  });
}

$("test-file").addEventListener("click", () => $<HTMLInputElement>("test-file-input").click());
$<HTMLInputElement>("test-file-input").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  // 1 行に「ユーザー ID,コメント」。ユーザー ID が 0 なら放送者
  for (const l of linesWithoutBlank((await readText(file)).text)) {
    const words = l.split(",");
    if (words.length < 2) continue;
    game.receiveComment({
      no: injectedNo--,
      userId: words[0],
      content: words[1],
      source: words[0] === "0" ? ChatSource.Broadcaster : ChatSource.General,
    });
  }
});

const speed = $<HTMLInputElement>("speed");
speed.addEventListener("input", () => setSpeed(Number(speed.value)));
$("speed-toggle").addEventListener("click", () => setSpeed(player.speed === 1 ? 0 : 1));
function setSpeed(v: number): void {
  player.speed = v;
  speed.value = String(v);
  $("speed-value").textContent = v.toFixed(2);
}

// ---- ツールバーの切り替え ----

function bindToggle(buttonId: string, key: "showSinglePlayBar" | "showTestBar" | "showControlPanel"): void {
  $(buttonId).addEventListener("click", () => game.updateSettings({ [key]: !game.settings[key] }));
}
bindToggle("toggle-single", "showSinglePlayBar");
bindToggle("toggle-test", "showTestBar");
bindToggle("toggle-panel", "showControlPanel");
new ControlPanel(game, $("control-panel"));

// ---- 画面の大きさ・表示方法 ----

const sizeInput = $<HTMLInputElement>("size");
function applySize(): void {
  const size = parseSize(sizeInput.value);
  if (size) game.updateSettings({ windowWidth: size.width, windowHeight: size.height });
  sizeInput.value = `${game.settings.windowWidth}×${game.settings.windowHeight}`;
}
sizeInput.addEventListener("change", applySize);
sizeInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") applySize();
});
$<HTMLSelectElement>("stretch").addEventListener("change", (e) =>
  game.updateSettings({ mediaStretch: (e.target as HTMLSelectElement).value as Settings["mediaStretch"] }),
);

// ---- 配信用の別ウィンドウ ----

async function openBroadcast(kind: BroadcastKind): Promise<void> {
  try {
    await broadcast.open(kind, game.lyricTitle || APP_TITLE);
  } catch (e) {
    game.setStatus(e instanceof Error ? e.message : String(e));
  }
}
$("popout").addEventListener("click", () => void openBroadcast("popup"));
$("pip").addEventListener("click", () => void openBroadcast("pip"));
$("pip").hidden = !pipSupported();
$("popin").addEventListener("click", () => broadcast.close());

// ---- ダイアログ：設定 ----

const settingsForm = $<HTMLFormElement>("settings-form");
function fillSettingsForm(): void {
  const s = game.settings;
  const f = settingsForm.elements as HTMLFormControlsCollection & Record<string, HTMLInputElement & HTMLSelectElement>;
  f["displayCommentPattern"].value = s.displayCommentPattern;
  f["highlightUsers"].value = s.highlightUsers;
  f["bottomGridOpacity"].value = String(s.bottomGridOpacity);
  $("opacity-value").textContent = s.bottomGridOpacity.toFixed(2);
  f["showTimeOnLyricsGrid"].checked = s.showTimeOnLyricsGrid;
  f["singlePlayTextBoxFontSize"].value = String(s.singlePlayTextBoxFontSize);
  f["separateMedia"].checked = s.separateMedia;
  f["messageFontFamily"].value = s.messageFontFamily;
  f["lyricFontFamily"].value = s.lyricFontFamily;
  f["rankingFontFamily"].value = s.rankingFontFamily;
}

// フォントの候補。Chrome・Edge では、パソコンに入っているフォントの一覧も出せる（Local Font Access API。初回は許可を求められる）
const COMMON_FONTS = [
  "Yu Gothic UI",
  "Yu Gothic",
  "Meiryo UI",
  "Meiryo",
  "BIZ UDPGothic",
  "BIZ UDPMincho",
  "MS PGothic",
  "UD Digi Kyokasho NP-B",
  "Hiragino Sans",
  "Hiragino Maru Gothic ProN",
  "Hiragino Mincho ProN",
  "Noto Sans JP",
  "Noto Serif JP",
];
function setFontList(names: Iterable<string>): void {
  $("font-list").replaceChildren(...[...new Set(names)].map((n) => new Option(n)));
}
setFontList(COMMON_FONTS);
{
  const w = window as Window & { queryLocalFonts?: () => Promise<{ family: string }[]> };
  const button = $<HTMLButtonElement>("load-fonts");
  button.hidden = !w.queryLocalFonts;
  button.addEventListener("click", async () => {
    try {
      const fonts = await w.queryLocalFonts!();
      const families = [...new Set(fonts.map((f) => f.family))].sort((a, b) => a.localeCompare(b, "ja"));
      setFontList(families);
      $("font-note").textContent = `${families.length} 個のフォントを候補に出しました。入力欄をクリックすると選べます。`;
    } catch {
      $("font-note").textContent = "フォントの一覧を読めませんでした（ブラウザの許可が必要です）。名前を直接入れてください。";
    }
  });
}
{
  const sel = settingsForm.elements.namedItem("singlePlayTextBoxFontSize") as HTMLSelectElement;
  for (const n of SINGLE_PLAY_FONT_SIZES) sel.add(new Option(String(n), String(n)));
}
settingsForm.addEventListener("input", (e) => {
  const t = e.target as HTMLInputElement;
  if (!t.name) return; // 名前のない欄（画面の大きさなど）は個別に扱う
  const v: unknown =
    t.type === "checkbox" ? t.checked : t.type === "range" || t.tagName === "SELECT" ? Number(t.value) : t.value;
  game.updateSettings({ [t.name]: v } as Partial<Settings>);
  if (t.name === "bottomGridOpacity") $("opacity-value").textContent = Number(t.value).toFixed(2);
});
$("settings").addEventListener("click", () => {
  fillSettingsForm();
  $<HTMLDialogElement>("settings-dialog").showModal();
});

// ---- ダイアログ：採点結果 ----

let selectedUser: User | null = null;
function renderResults(): void {
  const body = $("rank-body");
  body.replaceChildren(
    ...game.rankedUsers.map((u) => {
      const tr = document.createElement("tr");
      for (const v of [u.rank ?? "", u.score, u.name, u.previousRank ?? "", u.totalScore]) {
        const td = document.createElement("td");
        td.textContent = String(v);
        tr.append(td);
      }
      tr.tabIndex = 0;
      tr.classList.toggle("selected", u === selectedUser);
      tr.addEventListener("click", () => {
        selectedUser = u;
        renderResults();
      });
      return tr;
    }),
  );
  const detail = $("result-body");
  detail.replaceChildren(
    ...(selectedUser?.scoringResults ?? []).map((r) => {
      const tr = document.createElement("tr");
      for (const v of [r.commentNo ?? "", r.rating === Rating.None ? "" : r.rating, r.text ?? ""]) {
        const td = document.createElement("td");
        td.textContent = String(v);
        tr.append(td);
      }
      tr.className = `rating-${r.rating.toLowerCase()}`;
      return tr;
    }),
  );
}
game.on("ranking", () => {
  if ($<HTMLDialogElement>("results-dialog").open) {
    renderResults();
    renderPublish();
  }
});
$("results").addEventListener("click", () => {
  selectedUser = null;
  renderResults();
  renderPublish();
  if (!published) {
    $("publish-note").textContent = PUBLISH_NOTE;
    $("publish-note").classList.remove("error");
  }
  $<HTMLDialogElement>("results-dialog").showModal();
});
// ---- 採点結果の公開（Web 版で追加） ----

let published: { id: string; url: string } | null = null;
const PUBLISH_NOTE = $("publish-note").textContent ?? "";
/** 公開の結果を知らせる。ダイアログの下のステータスバーは見えないので、ダイアログの中にも出す */
function publishMessage(message: string, isError = false): void {
  game.setStatus(message);
  $("publish-note").textContent = message;
  $("publish-note").classList.toggle("error", isError);
}
let playedAt = new Date();
game.on("state", () => {
  // 新しく曲を始めたら、前の曲の公開状態は表示しない
  if (game.playing && published) {
    published = null;
    renderPublish();
  }
  if (game.playing) playedAt = new Date();
});

function renderPublish(): void {
  const canPublish = !game.playing && game.rankedUsers.length > 0;
  $<HTMLButtonElement>("publish-results").disabled = !canPublish || !!published;
  $("publish-url").hidden = !published;
  const link = $<HTMLAnchorElement>("publish-link");
  link.href = published?.url ?? "";
  link.textContent = published?.url ?? "";
}

/** 歌詞の行が出る、曲の中の時間（秒） */
function lineTime(lineIndex: number | undefined): number | null {
  const lyrics = game.lyrics;
  const line = lineIndex === undefined ? undefined : lyrics?.lines[lineIndex];
  return line && lyrics ? Math.max(0, Math.round((line.timePosition + lyrics.offset) * 10) / 10) : null;
}

async function publishResults(): Promise<void> {
  if (!loggedIn) {
    publishMessage("採点結果を公開するには、ニコニコにログインしてください", true);
    return;
  }
  const data = {
    title: game.lyricTitle,
    playedAt: playedAt.toISOString(),
    ranking: game.rankedUsers.map((u) => ({
      rank: u.rank,
      name: u.name,
      score: u.score,
      previousRank: u.previousRank,
      totalScore: u.totalScore,
      // 打った言葉は送らない（歌詞をサーバーに置かないため）。代わりに歌詞の何行目・何語目か、その行の時間を送る
      results: u.scoringResults.map((r) => ({
        no: r.commentNo ?? null,
        rating: r.rating,
        line: r.lineIndex ?? null,
        word: r.wordIndex ?? null,
        count: r.skipCount ?? null,
        time: lineTime(r.lineIndex),
      })),
    })),
  };
  $<HTMLButtonElement>("publish-results").disabled = true;
  try {
    const res = await fetch("/play/api/results", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; url?: string; error?: string };
    if (!res.ok || !body.id || !body.url) throw new Error(body.error ?? `公開できませんでした（${res.status}）`);
    published = { id: body.id, url: body.url };
    publishMessage("採点結果を公開しました。この URL を参加者に知らせてください（30 日で消えます）");
  } catch (e) {
    publishMessage(e instanceof Error ? e.message : String(e), true);
  } finally {
    renderPublish();
  }
}

async function unpublishResults(): Promise<void> {
  if (!published) return;
  const res = await fetch(`/play/api/results/${published.id}`, { method: "DELETE" }).catch(() => null);
  if (res?.ok) {
    published = null;
    publishMessage("採点結果の公開をやめました");
  } else {
    const body = res ? ((await res.json().catch(() => ({}))) as { error?: string }) : {};
    publishMessage(body.error ?? "公開をやめられませんでした", true);
  }
  renderPublish();
}

$("publish-results").addEventListener("click", () => void publishResults());
$("unpublish-results").addEventListener("click", () => void unpublishResults());
$("copy-publish-url").addEventListener("click", async () => {
  if (!published) return;
  try {
    await navigator.clipboard.writeText(published.url);
    publishMessage("URL をコピーしました");
  } catch {
    publishMessage("クリップボードへのコピーに失敗しました", true);
  }
});

$("copy-results").addEventListener("click", async () => {
  const text = game.rankedUsers.map((u) => `${u.rank ?? ""}\t${u.score}\t${u.name}\t${u.id}\r\n`).join("");
  try {
    await navigator.clipboard.writeText(text);
    game.setStatus("採点結果をコピーしました");
  } catch {
    game.setStatus("クリップボードへのコピーに失敗しました");
  }
});

// ---- ダイアログ：置換後歌詞表示 ----

async function renderReplacedLyrics(): Promise<void> {
  const lyrics = game.lyrics;
  if (!lyrics) return;
  const r = await readLyricsFiles(lyrics); // 置換ファイル・歌詞を読み直す（編集を反映する）
  if (!r.ok && r.message) alert(r.message);
  $("lyrics-text").textContent = lyrics.lines.flatMap((l) => l.yomi.map((y) => `${y}\n`)).join("");
  $("lyrics-dialog-title").textContent = lyrics.title;
}
$("show-lyrics").addEventListener("click", async () => {
  await renderReplacedLyrics();
  $<HTMLDialogElement>("lyrics-dialog").showModal();
});
$("reload-lyrics").addEventListener("click", () => void renderReplacedLyrics());

// ---- 置換ファイルの生成 ----

$("gen-repl").addEventListener("click", () => $<HTMLInputElement>("gen-input").click());
$<HTMLInputElement>("gen-input").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  game.setStatus("置換ファイルを作っています（初回は辞書の読み込みに時間がかかります）…");
  try {
    const { generateReplacementWords } = await import("./replgen");
    const text = await generateReplacementWords((await readText(file)).text);
    const name = `${file.name.replace(/\.[^.]*$/, "")}.repl.txt`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    game.setStatus(`ファイル名「${name}」で保存しました。`);
  } catch (err) {
    game.setStatus(`置換ファイルを作れませんでした: ${err instanceof Error ? err.message : err}`);
  }
});

// ---- 表示の更新 ----

function renderButtons(): void {
  const set = (id: string, enabled: boolean) => ($<HTMLButtonElement>(id).disabled = !enabled);
  set("connect", !!liveIdInput.value.trim() && !receiver && !connecting);
  $("connect").hidden = !!receiver;
  $("disconnect").hidden = !receiver;
  const connected = !!receiver && game.connected;
  $("conn-state").classList.toggle("on", connected);
  $("conn-text").textContent = connected ? `接続中: ${connectedProgram}` : connecting ? "接続しています…" : "未接続";
  set("open", !game.playing);
  set("open-files", !game.playing);
  set("play", game.canPlay && player.hasAudio);
  set("stop", game.playing);
  set("show-lyrics", game.loaded);
  liveIdInput.disabled = connecting;
  $("popout").setAttribute("aria-pressed", String(broadcast.isOpen && broadcast.currentKind === "popup"));
  $("pip").setAttribute("aria-pressed", String(broadcast.isOpen && broadcast.currentKind === "pip"));
}

function renderSettings(): void {
  const s = game.settings;
  $("single-bar").hidden = !s.showSinglePlayBar;
  $("test-bar").hidden = !s.showTestBar;
  $("toggle-single").setAttribute("aria-pressed", String(s.showSinglePlayBar));
  $("toggle-test").setAttribute("aria-pressed", String(s.showTestBar));
  $("toggle-panel").setAttribute("aria-pressed", String(s.showControlPanel));
  $("single-input").style.fontSize = `${s.singlePlayTextBoxFontSize}px`;
  if (document.activeElement !== sizeInput) sizeInput.value = `${s.windowWidth}×${s.windowHeight}`;
  $<HTMLSelectElement>("stretch").value = s.mediaStretch;
}

renderSettings();
renderButtons();
game.showVersionInformation();

// 開発時の確認用
if (import.meta.env.DEV) Object.assign(window, { __nt: { game, screen, broadcast, player } });
