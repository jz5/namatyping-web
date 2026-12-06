/**
 * ニコ生タイピング Web 版のメイン画面（Windows 版 ScreenWindow の移植）
 */
import "./style.css";
import "./screen.css";
import { fetchMe, logout, startLogin } from "./auth";
import { BroadcastWindow, pipSupported, type BroadcastKind } from "./broadcast";
import { ControlPanel } from "./controlPanel";
import { applyIcons } from "./icons";
import { installBalloons, setTip } from "./balloon";
import { DEMO_LABEL, DEMO_RESULTS_KEY, DEMO_RESULTS_PATH, demoFiles, DemoRun } from "./demo";
import { FontCatalog, FontPicker } from "./fontPicker";
import { sourceFromDirectory, sourceFromFileHandles, sourceFromFiles, readText, type FileSource } from "./core/files";
import { APP_TITLE, ChatSource, Game, Rating, type User } from "./core/game";
import { findCandidates, loadLyrics, readLyricsFiles, type Lyrics } from "./core/lyrics";
import { COLOR_KEYS, DEFAULT_SETTINGS, loadSettings, parseSize, saveSettings, SINGLE_PLAY_FONT_SIZES, type Settings } from "./core/settings";
import { formatTime, linesWithoutBlank } from "./core/text";
import { CommentReceiver, CommentSource, fetchProgram, fetchWebSocketUrl, NicoliveError } from "./nicolive";
import { MediaPlayer } from "./player";
import { Screen } from "./screen";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

applyIcons(document);
installBalloons(document);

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
// すぐにはログアウトせず、確かめてから（押し間違えると、配信中に接続や公開ができなくなるため）
const logoutDialog = $<HTMLDialogElement>("logout-dialog");
$("logout").addEventListener("click", () => {
  logoutDialog.returnValue = "";
  logoutDialog.showModal();
});
logoutDialog.addEventListener("close", async () => {
  if (logoutDialog.returnValue !== "logout") return;
  await logout();
  await renderAuth();
  game.setStatus("ログアウトしました");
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
  // ドロップの中身は、イベントの処理を抜けると読めなくなるので、await の前にすべて受け取っておく
  const entries = items.map((i) => i.webkitGetAsEntry?.()).filter((x): x is FileSystemEntry => !!x);
  const droppedFiles = [...(e.dataTransfer?.files ?? [])];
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
  // ファイルを落とした場合も、ハンドルがあれば「再読み込み」で編集後の内容を読める
  if (handles.length > 0 && handles.every((h) => h?.kind === "file")) {
    await openSource(sourceFromFileHandles(handles as FileSystemFileHandle[]));
    return;
  }
  const dirEntry = entries.find((x) => x.isDirectory) as FileSystemDirectoryEntry | undefined;
  if (dirEntry) {
    await openSource(sourceFromFiles(await readDirectoryEntry(dirEntry), dirEntry.name));
    return;
  }
  if (droppedFiles.length > 0) await openSource(sourceFromFiles(droppedFiles));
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
/** ファイルをまとめて選ぶ。Chrome・Edge ではハンドルで受け取り、「再読み込み」で編集後の内容を読めるようにする */
async function openFiles(): Promise<void> {
  const w = window as Window & { showOpenFilePicker?: (o?: object) => Promise<FileSystemFileHandle[]> };
  if (!w.showOpenFilePicker) {
    $<HTMLInputElement>("files-input").click();
    return;
  }
  let handles: FileSystemFileHandle[];
  try {
    handles = await w.showOpenFilePicker({ id: "namatyping-songs", multiple: true });
  } catch {
    return; // キャンセル
  }
  if (handles.length > 0) await openSource(sourceFromFileHandles(handles));
}
$("open-files").addEventListener("click", () => void openFiles());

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

const BROADCAST_TIPS = {
  popup: "配信用ウィンドウ：配信用の画面を別のウィンドウに表示します。配信ソフトでそのウィンドウをキャプチャしてください",
  pip: "最前面：配信用の画面を、常に最前面に表示されるウィンドウ（ピクチャー イン ピクチャー）に表示します",
  close: "表示中：もう一度押すと、配信用の画面をこのウィンドウに戻します",
};
/** 開いているウィンドウのボタンをもう一度押したら、このウィンドウに戻す（ボタンは切り替え式） */
async function openBroadcast(kind: BroadcastKind): Promise<void> {
  if (broadcast.isOpen && broadcast.currentKind === kind) {
    broadcast.close();
    return;
  }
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
  for (const k of COLOR_KEYS) f[k].value = s[k];
}

// 設定のタブ（矢印キーでも切り替える）
const settingsTabs = [...document.querySelectorAll<HTMLButtonElement>("#settings-dialog [role=tab]")];
function selectSettingsTab(tab: HTMLButtonElement, focus = false): void {
  for (const t of settingsTabs) {
    const on = t === tab;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute("aria-controls")!).hidden = !on;
  }
  if (focus) tab.focus();
}
for (const t of settingsTabs) {
  t.addEventListener("click", () => selectSettingsTab(t));
  t.addEventListener("keydown", (e) => {
    const i = settingsTabs.indexOf(t);
    const n = settingsTabs.length;
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1 + n, Home: 0, End: n - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    selectSettingsTab(settingsTabs[next % n], true);
  });
}
$("reset-colors").addEventListener("click", () => {
  game.updateSettings(Object.fromEntries(COLOR_KEYS.map((k) => [k, DEFAULT_SETTINGS[k]])) as Partial<Settings>);
  fillSettingsForm();
});

// フォントの選択（ログ・歌詞・ランキング・再生時間・曲名）
const fontCatalog = new FontCatalog();
const fontPickers = (
  [
    ["message", "ログ", "messageFontFamily"],
    ["lyric", "歌詞", "lyricFontFamily"],
    ["ranking", "ランキング", "rankingFontFamily"],
    ["time", "再生時間", "timeFontFamily"],
    ["title", "曲名", "titleFontFamily"],
  ] as const
).map(([id, label, key]) => {
  const picker = new FontPicker(fontCatalog, label, () => game.settings[key], (family) => game.updateSettings({ [key]: family }));
  $(`font-${id}`).replaceWith(picker.root);
  return picker;
});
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
    $("publish-note").textContent = isDemoResult() ? DEMO_NOTE : PUBLISH_NOTE;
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
    screen.setResultsQr(null);
    renderPublish();
  }
  if (game.playing) playedAt = new Date();
});

/** デモの採点結果か（公開できない。代わりに参加者向けのページの見本を出す） */
const isDemoResult = () => game.lyrics?.source.label === DEMO_LABEL;
const DEMO_NOTE = "デモの採点結果は公開できません。参加者が見るページの見本を、このブラウザの中だけで開けます。";

function renderPublish(): void {
  const canPublish = !game.playing && game.rankedUsers.length > 0;
  const demo = isDemoResult();
  $("publish-results").hidden = demo;
  $("demo-preview").hidden = !demo;
  $<HTMLButtonElement>("demo-preview").disabled = !canPublish;
  $<HTMLButtonElement>("publish-results").disabled = !canPublish || !!published;
  $("publish-url").hidden = !published;
  const link = $<HTMLAnchorElement>("publish-link");
  link.href = published?.url ?? "";
  link.textContent = published?.url ?? "";
  $("show-qr").setAttribute("aria-pressed", String(screen.resultsQrShown));
}

/** 歌詞の行が出る、曲の中の時間（秒） */
function lineTime(lineIndex: number | undefined): number | null {
  const lyrics = game.lyrics;
  const line = lineIndex === undefined ? undefined : lyrics?.lines[lineIndex];
  return line && lyrics ? Math.max(0, Math.round((line.timePosition + lyrics.offset) * 10) / 10) : null;
}

/** 公開する採点結果（名前・得点・判定の履歴。打った言葉とユーザー ID は含めない） */
function resultsData() {
  return {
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
}

async function publishResults(): Promise<void> {
  if (!loggedIn) {
    publishMessage("採点結果を公開するには、ニコニコにログインしてください", true);
    return;
  }
  const data = resultsData();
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
    screen.setResultsQr(null);
    publishMessage("採点結果の公開をやめました");
  } else {
    const body = res ? ((await res.json().catch(() => ({}))) as { error?: string }) : {};
    publishMessage(body.error ?? "公開をやめられませんでした", true);
  }
  renderPublish();
}

$("publish-results").addEventListener("click", () => void publishResults());
$("demo-preview").addEventListener("click", () => {
  // サーバーには送らず、このブラウザに置いて、結果のページ（/play/r/demo）で読む
  const now = new Date();
  const preview = { ...resultsData(), createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 30 * 86400000).toISOString() };
  try {
    localStorage.setItem(DEMO_RESULTS_KEY, JSON.stringify(preview));
  } catch {
    publishMessage("見本を開けませんでした（ブラウザに保存できません）", true);
    return;
  }
  window.open(DEMO_RESULTS_PATH, "_blank");
});

// ---- デモ（Web 版で追加） ----

let demo: { run: DemoRun; speedBefore: number; openResults: boolean } | null = null;
const demoDialog = $<HTMLDialogElement>("demo-dialog");
$("demo").addEventListener("click", () => {
  $<HTMLButtonElement>("demo-start").disabled = game.playing;
  demoDialog.showModal();
});
$("demo-start").addEventListener("click", () => {
  demoDialog.close();
  void startDemo(
    Number($<HTMLSelectElement>("demo-count").value),
    Number($<HTMLSelectElement>("demo-speed").value),
    $<HTMLInputElement>("demo-open-results").checked,
  );
});

async function startDemo(count: number, speed: number, openResults: boolean): Promise<void> {
  if (game.playing) return;
  await openSource(sourceFromFiles(demoFiles(), DEMO_LABEL));
  if (!isDemoResult()) return;
  // 音声の長さなどを読み終えてから始める
  if (!player.hasAudio) {
    await new Promise<void>((resolve) => {
      screen.video.addEventListener("loadedmetadata", () => resolve(), { once: true });
      setTimeout(resolve, 3000);
    });
  }
  if (!player.hasAudio) {
    game.setStatus("デモの曲を再生できませんでした");
    return;
  }
  const run = new DemoRun(game, count);
  run.start();
  demo = { run, speedBefore: player.speed, openResults };
  setSpeed(speed);
  game.play();
  screen.root.focus();
  game.setStatus(`デモ：${count} 人の参加者が打っています（ニコニコには接続していません）`);
}

setInterval(() => {
  if (!demo || !game.playing) return;
  // 最後の参加者が打ち終えたら、終了してランキングを出す
  if (demo.run.tick(player.position)) game.stop();
}, 50);

game.on("state", () => {
  if (!demo || game.playing) return;
  // 終了した（自動でも、手で押しても）
  const { speedBefore, openResults } = demo;
  demo = null;
  setSpeed(speedBefore);
  game.setStatus("デモが終わりました。「採点結果」で、ふだんと同じ結果の画面を見られます");
  if (!openResults) return;
  const wait = setInterval(() => {
    if (game.playing) clearInterval(wait);
    else if (!game.rankingInProgress) {
      clearInterval(wait);
      if (!document.querySelector("dialog[open]")) $("results").click();
    }
  }, 200);
});
$("show-qr").addEventListener("click", () => {
  if (!published) return;
  const show = !screen.resultsQrShown;
  screen.setResultsQr(show ? published.url : null);
  publishMessage(show ? "配信用の画面の右下に、採点結果の QR コードを表示しました" : "QR コードを消しました");
  renderPublish();
});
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
  for (const [id, kind] of [["popout", "popup"], ["pip", "pip"]] as const) {
    const open = broadcast.isOpen && broadcast.currentKind === kind;
    $(id).setAttribute("aria-pressed", String(open));
    setTip($(id), open ? BROADCAST_TIPS.close : BROADCAST_TIPS[kind]);
  }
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
  for (const p of fontPickers) p.render();
  $("stage-note").textContent = s.showControlPanel
    ? "操作パネルをこの画面に表示しているあいだは、配信用の画面に操作用のボタンを表示しません（ボタンが配信に映りません）"
    : "配信用の画面にマウスを乗せると、操作用のボタン（文字の大きさなど）が表示されます。「操作パネル」を押すと、ボタンをこの画面の横に表示し、配信用の画面には表示しなくなります";
}

renderSettings();
renderButtons();
game.showVersionInformation();

// 開発時の確認用
if (import.meta.env.DEV) Object.assign(window, { __nt: { game, screen, broadcast, player } });
