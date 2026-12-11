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
import { cupSvg, rankChangeElement } from "./rankBadge";
import { SetlistPanel, type SetlistItem } from "./setlist";
import { extractSavableEntries, indexedDbSetlist, restoreSetlistEntries, type SavedSetlistEntry } from "./setlistStore";
import { indexedDbStore, SOUND_IDS, SOUND_LABELS, SoundBoard, type SoundId } from "./sounds";
import { DEMO_LABEL, DEMO_RESULTS_KEY, DEMO_RESULTS_PATH, demoFiles, DemoRun } from "./demo";
import { ResultsWindow } from "./resultsWindow";
import { DEMO_PROGRAM, indexedDbPlays, playFileName, playsFile, toTsv, type PlayEntry, type PlayLog } from "./plays";
import { applyPlay, exportRecords, importRecordsFile, importRecordsMessage, indexedDbRecords, type RecordStore } from "./records";
import { difficulty, songKey, stars } from "./core/songInfo";
import { FontCatalog, FontPicker } from "./fontPicker";
import { collectDirectorySources, sourceFromDirectory, sourceFromFileHandles, sourceFromFiles, readText, type FileSource } from "./core/files";
import { APP_TITLE, ChatSource, Game, Rating, type User } from "./core/game";
import { AUDIO_EXTENSIONS, findCandidates, loadLyrics, readLyricsFiles, VIDEO_EXTENSIONS, type Lyrics } from "./core/lyrics";
import { CHROMA_TRANSPARENT, COLOR_KEYS, DEFAULT_SETTINGS, LIMITS, loadSettings, parseSize, saveSettings, SINGLE_PLAY_FONT_SIZES, type Settings } from "./core/settings";
import { formatTime, linesWithoutBlank } from "./core/text";
import { CommentReceiver, CommentSource, disconnectMessage, fetchProgram, fetchWebSocketUrl, NicoliveError } from "./nicolive";
import { MediaPlayer } from "./player";
import { Screen } from "./screen";
import { startAnalytics } from "./analytics";
import { resetBrowserData } from "./reset";
import { countUnreplacedWords, hasUnreplacedKanji, missingReplTemplate, splitKanjiSegments } from "./replCheck";
import { AutoStopController } from "./autoStop";
import { participantId, programSalt } from "./participantId";
import { AutoPublish } from "./autoPublish";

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
let mountedDoc: Document | null = null;
let resumeClick: { doc: Document; fn: () => void } | null = null;
function onScreenVisibilityChange(): void {
  renderBroadcastWarning();
  void updateWakeLock();
}
/** 画面を移す。移した先で再生を再開できなければ、クリックで再開してもらう */
function mountScreen(container: HTMLElement): void {
  const doc = container.ownerDocument;
  if (mountedDoc && mountedDoc !== document && mountedDoc !== doc) {
    mountedDoc.removeEventListener("keydown", effectShortcut);
    mountedDoc.removeEventListener("visibilitychange", onScreenVisibilityChange);
  }
  if (resumeClick) {
    resumeClick.doc.removeEventListener("click", resumeClick.fn);
    resumeClick = null;
  }
  mountedDoc = doc;
  // 配信用ウィンドウを前にしているときも、数字キーで演出を出せるように（メイン画面には下で 1 度だけ登録済み）
  if (doc !== document) {
    doc.addEventListener("keydown", effectShortcut);
    // 配信用ウィンドウが隠れたら知らせる。スリープを防ぐ処理も、見えているウィンドウでやり直す
    doc.addEventListener("visibilitychange", onScreenVisibilityChange);
  }
  void player
    .keepStateDuring(() => screen.mount(container))
    .then((ok) => {
      if (ok || mountedDoc !== doc) return;
      game.setStatus("再生を再開できませんでした。配信用の画面をクリックすると再開します");
      const fn = () => {
        resumeClick = null;
        void player.resume().catch(() => {});
      };
      resumeClick = { doc, fn };
      doc.addEventListener("click", fn, { once: true });
    });
  autoStop.migrate();
}
const broadcast = new BroadcastWindow(screen, screenHome, mountScreen, (open) => {
  stage.classList.toggle("popped", open);
  renderButtons();
  renderBroadcastWarning();
  void updateWakeLock();
});

/** 配信用ウィンドウが隠れている（最小化・ほかのウィンドウの下）と、ブラウザが描画を止める。そのときに知らせる */
function renderBroadcastWarning(): void {
  const hidden = broadcast.isOpen && screen.window.document.visibilityState === "hidden";
  $("broadcast-warning").hidden = !hidden;
}

// ---- スリープを防ぐ（Web 版で追加） ----
// プレイ中・配信用ウィンドウを出している間・番組に接続している間は、画面を消さない（消えると配信が止まる）
let wakeLock: WakeLockSentinel | null = null;
async function updateWakeLock(): Promise<void> {
  const want = game.playing || game.connected || broadcast.isOpen;
  if (!want) {
    const w = wakeLock;
    wakeLock = null;
    await w?.release().catch(() => {});
    return;
  }
  if (wakeLock && !wakeLock.released) return;
  // 見えているウィンドウからしか頼めないので、このページか配信用ウィンドウの見えている方で頼む
  const win = document.visibilityState === "visible" ? window : screen.window;
  if (win.document.visibilityState !== "visible" || !("wakeLock" in win.navigator)) return;
  try {
    wakeLock = await win.navigator.wakeLock.request("screen");
  } catch {
    // 電池の残りが少ないときなどは断られる。そのときは何もしない
  }
}
document.addEventListener("visibilitychange", () => void updateWakeLock());

// コメントの勢い（この 1 分間のコメント数）
setInterval(() => {
  const n = game.commentsPerMinute;
  const el = $("comment-rate");
  el.hidden = !game.connected && n === 0;
  el.textContent = `コメント ${n}/分`;
}, 1000);

let receiver: CommentReceiver | null = null;
let connectedProgram = ""; // 接続中の番組 ID（表示用）
let connectedProgramTitle = ""; // 接続中の番組のタイトル（保存する採点結果に入れる）
let connecting = false;
/** 接続試行の連番（接続中に切断・ログアウトされたら、古い非同期処理を捨てる） */
let connectSeq = 0;
let reconnectingText = ""; // 自動再接続中の表示（空なら再接続中ではない）
let loggedIn = false;
let injectedNo = -1; // 入力したコメントの番号（負の数で減らしていく）

// ---- OBS のブラウザソース（Web 版で追加） ----
// このページを OBS のブラウザソースで開いたか（OBS は window.obsstudio を置く）。
// クロマキーの色を「透過」にすると、画面の後ろのページの地も透明にして、OBS でそのまま重ねられるようにする（src/style.css）
const inObs = "obsstudio" in window;
document.documentElement.classList.toggle("obs", inObs);
function renderSeeThrough(): void {
  const s = game.settings;
  document.documentElement.classList.toggle("see-through", s.separateMedia && s.chromaColor === CHROMA_TRANSPARENT);
}
game.on("settings", renderSeeThrough);
renderSeeThrough();

// ---- 画面を縮めて並べる（Web 版で追加） ----
// ウィンドウの幅（高さ）が足りないときは、セットリスト・操作パネルを画面の下に回さず、画面を縮めて横に並べる。
// 配信用ウィンドウ・最前面では、いつも原寸。
function fitScreen(): void {
  screenHome.style.zoom = "";
  const note = $("screen-scale-note");
  note.hidden = true;
  if (stage.classList.contains("popped") || !screenHome.firstElementChild) return;
  const cs = getComputedStyle(stage);
  const gap = parseFloat(cs.columnGap) || 0;
  const panels = [...stage.querySelectorAll<HTMLElement>(":scope > aside:not([hidden])")];
  const availW = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - panels.reduce((w, p) => w + p.offsetWidth + gap, 0);
  const availH = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 24; // 下の注意書きの分
  const { width, height } = screen.outerSize;
  const z = Math.min(1, availW / width, availH / height);
  if (z >= 1) return;
  const zoom = Math.max(0.25, Math.floor(z * 100) / 100);
  screenHome.style.zoom = String(zoom);
  note.textContent = inObs
    ? `画面を ${Math.round(zoom * 100)}% に縮めて表示しています。ブラウザソースの幅・高さを大きくすると、原寸で映ります`
    : `画面を ${Math.round(zoom * 100)}% に縮めて表示しています。配信用ウィンドウでは原寸で映ります`;
  note.hidden = false;
}
const fitObserver = new ResizeObserver(() => fitScreen());
fitObserver.observe(stage);
for (const p of stage.querySelectorAll(":scope > aside")) fitObserver.observe(p);
new MutationObserver(() => fitScreen()).observe(stage, { attributes: true, attributeFilter: ["class"] });

game.on("settings", () => {
  saveSettings(game.settings);
  broadcast.fit();
  renderSettings();
  fitScreen();
});
game.on("state", () => {
  renderButtons();
  void updateWakeLock();
});
game.on("status", () => ($("status").textContent = game.statusMessage));
/**
 * 配信用ウィンドウのタイトルとアドレス欄に出す文字。設定で決めた文字（{曲名} は今の曲名に置き換える）。
 * 決めていなければ、タイトルは曲名で、アドレス欄はそのまま
 */
function updateBroadcastCaption(): void {
  const custom = game.settings.broadcastCaption.trim().replaceAll("{曲名}", game.lyricTitle);
  broadcast.setCaption(custom || game.lyricTitle || APP_TITLE, custom);
}
game.on("lyrics", () => {
  document.title = game.lyricTitle ? `${game.lyricTitle} - ${APP_TITLE}` : `${APP_TITLE} Web 版`;
  updateBroadcastCaption();
});
game.on("settings", updateBroadcastCaption);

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
  // 番組の接続先は OAuth の API（wsendpoint）でだけ取る。視聴ページの接続先を使う未ログインの経路は、公式ではないので使わない
  if (!loggedIn) {
    game.setStatus("番組に接続するには、「ニコニコにログイン」でログインしてください");
    return;
  }
  const seq = ++connectSeq;
  connecting = true;
  renderButtons();
  try {
    game.setStatus(`接続しています: ${id}`);
    const program = await fetchProgram(id);
    if (seq !== connectSeq) return;
    const lv = program.programId || id;
    if (program.status && program.status !== "ON_AIR") throw new NicoliveError("", "PROGRAM_ENDED");
    const url = await fetchWebSocketUrl(lv);
    if (seq !== connectSeq) return;
    const r = new CommentReceiver({
      onComment: (c) => {
        if (receiver !== r) return;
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
        });
      },
      onLog: (m) => console.debug("[nicolive]", m),
      onStats: () => {},
      onConnectionChange: (connected, reason) => {
        if (receiver !== r) return;
        game.setConnected(connected);
        if (connected) {
          reconnectingText = "";
          connectedProgram = lv;
          connectedProgramTitle = program.title ?? "";
          game.setStatus(`接続しました: ${lv}`);
          renderButtons();
        } else if (!r.isReconnecting) {
          receiver = null;
          reconnectingText = "";
          game.setStatus(disconnectMessage(reason));
          renderButtons();
          if (reason === "UNAUTHORIZED") void renderAuth();
        }
      },
      onReconnecting: (attempt, max) => {
        if (receiver !== r) return;
        reconnectingText = `再接続中…（${attempt}/${max}）`;
        game.setStatus(`接続が切れました。再接続しています（${attempt}/${max}）…`);
        renderButtons();
      },
    });
    r.broadcasterId = program.broadcasterId ?? "";
    receiver = r;
    await r.start(url, { getUrl: () => fetchWebSocketUrl(lv) });
    if (seq !== connectSeq) {
      r.stop();
      return;
    }
    game.recommendDisablingCommentFilter();
  } catch (e) {
    if (seq !== connectSeq) return;
    receiver?.stop();
    receiver = null;
    reconnectingText = "";
    const code = e instanceof NicoliveError ? e.code : "";
    if (code === "PROGRAM_NOT_BEGUN" || code === "PROGRAM_ENDED") game.setStatus(`「${id}」は現在配信中ではありません。`);
    else if (code === "UNAUTHORIZED") {
      game.setStatus("ログインの有効期限が切れました。「ニコニコにログイン」でログインし直してください");
      void renderAuth();
    } else if (code !== "") game.setStatus(code);
    else game.setStatus(e instanceof Error ? e.message : String(e));
  } finally {
    if (seq === connectSeq) {
      connecting = false;
      renderButtons();
    }
  }
}

function disconnect(showMessage = true): void {
  connectSeq++;
  const hadWork = !!receiver || connecting;
  connecting = false;
  if (!hadWork) return;
  const r = receiver;
  receiver = null;
  reconnectingText = "";
  r?.stop();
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
  // ログアウトしたら番組の接続も切る（つないだままだと、再接続のたびにログインの期限切れで失敗する）
  disconnect(false);
  try {
    await logout();
    game.setStatus("ログアウトしました");
  } catch {
    game.setStatus("ログアウトできませんでした。時間をおいて、もう一度試してください");
  }
  await renderAuth();
});
{
  const err = new URLSearchParams(location.search).get("error");
  if (err) {
    game.setStatus("ログインに失敗しました");
    history.replaceState(null, "", location.pathname);
  }
  // 「すべてのデータを消す」で、データは消せたがログアウトできなかったとき
  if (new URLSearchParams(location.search).get("reset") === "logout-failed") {
    game.setStatus("このブラウザのデータは消しましたが、ログアウトできませんでした。もう一度ログアウトしてください");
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
    const [source] = await reuseKnownSources([await sourceFromDirectory(dir)]);
    await openSource(source);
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
  if (game.playing || screen.countingDown) return;
  const candidates = await findCandidates(source);
  if (game.playing || screen.countingDown) return;
  if (candidates.length === 0) {
    game.setStatus("XML または LRC ファイルがありません");
    return;
  }
  const name = candidates.length === 1 ? candidates[0] : await chooseCandidate(candidates);
  if (!name) return;
  await loadSong(source, name);
}

/** 今読み込んでいる曲（セットリストに足すため） */
let loadedSong: { title: string; source: FileSource; file: string } | null = null;
/** 読み込みが重なったときに古い結果を捨てるための連番 */
let loadSeq = 0;

async function loadSong(source: FileSource, name: string): Promise<boolean> {
  if (game.playing || screen.countingDown) return false;
  const seq = ++loadSeq;
  const { lyrics, message } = await loadLyrics(source, name);
  if (seq !== loadSeq || game.playing || screen.countingDown) return false;
  if (message) game.setStatus(message);
  if (!lyrics) return false;
  if (!(await applyLyrics(lyrics, seq))) return false;
  loadedSong = { title: lyrics.title, source, file: name };
  setlist.loaded(source, name);
  game.setStatus(message || `読み込みました: ${lyrics.title}`);
  return true;
}

// ---- セットリストと通しのランキング（Web 版で追加） ----

const setlistStore = typeof indexedDB === "undefined" ? null : indexedDbSetlist();
let savedSetlistEntries: SavedSetlistEntry[] = [];
/**
 * 前回のセットリストを、復元するか消すかをまだ選んでいない。
 * その間は今のリストを保存しない（保存すると、復元する前に前回の分が上書きされるため）
 */
let restorePending = false;
/** フォルダからまとめて追加・復元の途中（ボタンを続けて押されても重ねて動かさない） */
let setlistWorking = false;
const hasDirectoryPicker = typeof (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";

/** セットリストを最後に描いたときの状態（renderButtons で、変わったときだけ描き直す） */
let lastSetlistKey = "";
const setlist = new SetlistPanel(game, $("setlist-panel"), {
  load: (item) => void loadSong(item.source, item.file),
  loaded: () => (loadedSong ? { ...loadedSong, level: game.difficulty?.level } : null),
  clearRecords: () => void clearRecords(),
  finishAndNext: (next) => void finishAndNext(next),
  addFolder: hasDirectoryPicker ? () => void addFolderToSetlist() : undefined,
  restore: setlistStore ? () => void restoreSavedSetlist() : undefined,
  discardSaved: setlistStore ? () => discardSavedSetlist() : undefined,
  onListChange: () => saveSetlist(),
  isBusy: () => screen.countingDown || setlistWorking,
});

if (setlistStore) {
  void setlistStore
    .load()
    .then((entries) => {
      // 読み込みを待つ間にリストを変えていたら、その保存を消さないように、前回の分は捨てる
      if (setlist.list.items.length > 0) return;
      savedSetlistEntries = entries;
      restorePending = entries.length > 0;
      setlist.setSavedCount(entries.length);
    })
    .catch(() => {});
}

/** 今のセットリストを保存する（前回の分を復元するか消すか選ぶまでは保存しない） */
function saveSetlist(): void {
  if (!setlistStore || restorePending) return;
  const entries = extractSavableEntries(setlist.list.items);
  if (entries.length === 0) void setlistStore.clear().catch(() => {});
  else void setlistStore.save(entries).catch(() => {});
}

/**
 * すでにセットリストや読み込み済みの曲にあるものと同じフォルダなら、その FileSource を使う。
 * セットリストは FileSource が同じかどうかで重複を見るので、同じフォルダを 2 回足しても重ならないようにする。
 * ただし FileSource のファイル一覧は作ったときのものなので、そのあとフォルダの中身が変わっていたら新しいほうを使う
 * （曲を足したフォルダを開き直したときに、新しい曲が候補に出るように）
 */
async function reuseKnownSources(sources: FileSource[]): Promise<FileSource[]> {
  const known = [...new Set([...setlist.list.items.map((i) => i.source), ...(loadedSong ? [loadedSong.source] : [])])].filter((s) => s.dirHandle);
  const out: FileSource[] = [];
  for (const source of sources) {
    let same: FileSource | undefined;
    if (source.dirHandle) {
      for (const k of known) {
        if (sameNames(k, source) && (await k.dirHandle!.isSameEntry(source.dirHandle).catch(() => false))) {
          same = k;
          break;
        }
      }
    }
    out.push(same ?? source);
  }
  return out;
}

/** 2 つの FileSource のファイル一覧が同じか（大文字・小文字は区別しない） */
function sameNames(a: FileSource, b: FileSource): boolean {
  const x = a.names().map((n) => n.toLowerCase()).sort();
  const y = b.names().map((n) => n.toLowerCase()).sort();
  return x.length === y.length && x.every((n, i) => n === y[i]);
}

/** フォルダ（および直下のサブフォルダ）から曲を探してセットリストにまとめて追加する */
async function addFolderToSetlist(): Promise<void> {
  if (game.playing || setlistWorking) return;
  const w = window as Window & { showDirectoryPicker?: (o?: object) => Promise<FileSystemDirectoryHandle> };
  if (!w.showDirectoryPicker) return;
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await w.showDirectoryPicker({ id: "namatyping-songs" });
  } catch {
    return; // キャンセル
  }
  setlistWorking = true;
  setlist.render();
  try {
    game.setStatus(`「${dir.name}」から曲を探しています…`);
    const sources = await reuseKnownSources(await collectDirectorySources(dir));
    const found: { title: string; source: FileSource; file: string; level?: number }[] = [];
    for (const source of sources) {
      for (const file of await findCandidates(source)) {
        const { lyrics } = await loadLyrics(source, file);
        if (!lyrics) continue;
        found.push({ title: lyrics.title || file, source, file, level: difficulty(lyrics)?.level });
      }
    }
    // 探している間に曲を始めたら、お知らせは上書きしない（曲は追加しておく）
    const quiet = game.playing;
    if (found.length === 0) {
      if (!quiet) game.setStatus(`「${dir.name}」には読み込める曲が見つかりませんでした`);
      return;
    }
    const added = setlist.addItems(found);
    if (!quiet) game.setStatus(added > 0 ? `セットリストに ${added} 曲を追加しました` : "見つかった曲はすでにセットリストに入っています");
  } catch (e) {
    game.setStatus(`「${dir.name}」を読めませんでした（${e instanceof Error ? e.message : String(e)}）`);
  } finally {
    setlistWorking = false;
    setlist.render();
  }
}

/** 保存しておいた前回のセットリストを復元する（読み取り許可を確認する）。今のリストがあれば、その後ろに足す */
async function restoreSavedSetlist(): Promise<void> {
  if (game.playing || setlistWorking || !restorePending) return;
  setlistWorking = true;
  setlist.render();
  try {
    const { restored, skipped } = await restoreSetlistEntries(savedSetlistEntries);
    if (restored.length === 0) {
      game.setStatus("セットリストを復元できませんでした（フォルダやファイルへの読み取り許可が必要です）");
      return;
    }
    const sources = await reuseKnownSources([...new Set(restored.map((r) => r.source))]);
    const map = new Map([...new Set(restored.map((r) => r.source))].map((s, i) => [s, sources[i]]));
    restorePending = false;
    savedSetlistEntries = [];
    setlist.setSavedCount(0);
    setlist.addItems(restored.map((r) => ({ ...r, source: map.get(r.source) ?? r.source })), false);
    // ここからは今のリスト（読めなかった曲は除く）を保存する
    saveSetlist();
    game.setStatus(
      skipped > 0
        ? `前回のセットリストから ${restored.length} 曲を復元しました（${skipped} 曲は読めませんでした）`
        : `前回のセットリストから ${restored.length} 曲を復元しました`,
    );
  } finally {
    setlistWorking = false;
    setlist.render();
  }
}

/** 前回のセットリストを復元せずに消し、今のリストを保存するようにする */
function discardSavedSetlist(): void {
  if (setlistWorking || !restorePending) return;
  restorePending = false;
  savedSetlistEntries = [];
  setlist.setSavedCount(0);
  saveSetlist();
  game.setStatus("前回のセットリストを消しました");
}

/** 曲を終えて、ランキングは出さずに次の曲を読み込む（セットリスト。最後に通しのランキングだけ出すとき） */
async function finishAndNext(next: SetlistItem | null): Promise<void> {
  if (!game.playing) return;
  const title = game.lyricTitle;
  game.stop(false);
  renderButtons();
  const done = `「${title}」の採点を済ませました（ランキングは出していません。点数は通しの合計に入ります）。`;
  if (!next) {
    game.setStatus(done + "最後の曲です。「通しのランキングを表示」で、合計点数のランキングを出せます");
    return;
  }
  // 読み込めなかったときは、読み込みのお知らせ（理由）を残す
  if (await loadSong(next.source, next.file)) game.setStatus(done + `次の曲「${next.title || next.file}」を読み込みました`);
}

async function applyLyrics(lyrics: Lyrics, seq: number): Promise<boolean> {
  game.setStatus(`読み込んでいます: ${lyrics.title}`);
  const found = await findPlayableMedia(lyrics);
  if (seq !== loadSeq || game.playing || screen.countingDown) return false;
  if ("error" in found) {
    // 再生できない曲は読み込まない（今の曲はそのまま）
    game.setStatus(found.error);
    return false;
  }
  const { file: media, isVideo } = found;
  const image = lyrics.imageFile ? await lyrics.source.get(lyrics.imageFile) : null;
  if (seq !== loadSeq || game.playing || screen.countingDown) return false;
  game.load(lyrics);
  void refreshSongRecord();
  screen.setImage(image);
  mediaName = media.name;
  mediaIsVideo = isVideo;
  player.load(media, mediaIsVideo);
  // 速度 0 の歌詞ファイルでは止まったままになるので、1 倍で始める
  setSpeed(lyrics.speed > 0 ? lyrics.speed : 1);
  player.pause();
  player.seek(0);
  renderButtons();
  return true;
}

/**
 * 曲の動画・音声のうち、このブラウザで再生できるものを探す（Web 版で追加）
 * XML・LRC が指すファイルを先に、なければ同じ名前のほかの形式（変換した MP4 など）を試す。
 * 実際に読み込んでみて、長さがわかれば再生できるとする。
 */
async function findPlayableMedia(lyrics: Lyrics): Promise<{ file: File; isVideo: boolean } | { error: string }> {
  const candidates: { name: string; isVideo: boolean }[] = [];
  const push = (name: string | undefined, isVideo: boolean) => {
    if (name && !candidates.some((c) => c.name.toLowerCase() === name.toLowerCase())) candidates.push({ name, isVideo });
  };
  push(lyrics.videoFile, true);
  push(lyrics.soundFile, false);
  const base = lyrics.lyricsFile.replace(/\.[^./]+$/, "").toLowerCase();
  for (const n of lyrics.source.names()) {
    if (!n.toLowerCase().startsWith(base + ".")) continue;
    const ext = n.slice(base.length).toLowerCase();
    if (VIDEO_EXTENSIONS.includes(ext)) push(n, true);
    else if (AUDIO_EXTENSIONS.includes(ext)) push(n, false);
  }
  const unplayable: string[] = [];
  for (const c of candidates) {
    const file = await lyrics.source.get(c.name);
    if (!file) continue;
    if (await canPlay(file)) return { file, isVideo: c.isVideo };
    unplayable.push(file.name);
  }
  if (unplayable.length === 0) return { error: `「${lyrics.title}」の動画またはサウンドファイルが見つかりません。読み込みませんでした` };
  return {
    error: `「${unplayable.join("」「")}」はこのブラウザで再生できないため、読み込みませんでした。壊れていないか確かめてください。WMV・WMA などは MP4・MP3 に変換して、同じ名前で置いてください`,
  };
}

/** ファイルを再生できるか（長さを読めるか）。8 秒で読めなければ、できないとする */
function canPlay(file: File): Promise<boolean> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    const done = (ok: boolean) => {
      clearTimeout(timer);
      v.removeAttribute("src");
      v.load();
      URL.revokeObjectURL(url);
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), 8000);
    v.preload = "metadata";
    v.muted = true;
    v.addEventListener("loadedmetadata", () => done(Number.isFinite(v.duration) ? v.duration > 0 : true), { once: true });
    v.addEventListener("error", () => done(false), { once: true });
    v.src = url;
  });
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
// セットリストに次の曲があるときは自動で終了しない（「終了して次の曲へ」で続けて、最後にまとめて発表できるように）
// 配信用ウィンドウ表示中も間引かれにくいよう、表示先のウィンドウのタイマーを使う
const autoStop = new AutoStopController(
  game,
  () => setlist.list.current !== null && setlist.list.next !== null,
  () => screen.window,
);
screen.video.addEventListener("ended", () => autoStop.onMediaEnded());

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
  if (!e.dataTransfer?.types.includes("Files")) return;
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
    const [source] = await reuseKnownSources([await sourceFromDirectory(dir)]);
    await openSource(source);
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
      reader.readEntries(
        async (batch) => {
          if (batch.length > 0) {
            all.push(...batch);
            next();
            return;
          }
          const files = await Promise.all(
            all.filter((x) => x.isFile).map((x) => new Promise<File>((r, j) => (x as FileSystemFileEntry).file(r, j))),
          ).catch(() => [] as File[]);
          resolve(files);
        },
        () => resolve([]),
      );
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
  if (!game.canPlay || screen.countingDown) return;
  const seconds = game.settings.countdownSeconds;
  const start = () => {
    game.play();
    renderButtons();
  };
  if (seconds > 0) {
    // 開始前のカウントダウン（Web 版で追加）。その間に「終了」を押すとやめる
    screen.startCountdown(seconds, start);
    renderButtons();
  } else {
    start();
  }
  screen.root.focus();
});
$("stop").addEventListener("click", () => {
  if (screen.countingDown) {
    screen.cancelCountdown();
    renderButtons();
    return;
  }
  game.stop();
});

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
    const sep = l.indexOf(",");
    if (sep < 0) continue;
    const userId = l.slice(0, sep);
    const content = l.slice(sep + 1);
    game.receiveComment({
      no: injectedNo--,
      userId,
      content,
      source: userId === "0" ? ChatSource.Broadcaster : ChatSource.General,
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

function bindToggle(buttonId: string, key: "showSinglePlayBar" | "showTestBar" | "showControlPanel" | "showEffectsBar" | "showSetlist"): void {
  $(buttonId).addEventListener("click", () => game.updateSettings({ [key]: !game.settings[key] }));
}
bindToggle("toggle-single", "showSinglePlayBar");
bindToggle("toggle-test", "showTestBar");
bindToggle("toggle-panel", "showControlPanel");
bindToggle("toggle-effects", "showEffectsBar");
bindToggle("toggle-setlist", "showSetlist");
new ControlPanel(game, $("control-panel"));

// ---- ツールのメニュー（たまに使うものをまとめる） ----
{
  const button = $("tools");
  const menu = $("tools-menu");
  const items = () => [...menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  menu.addEventListener("toggle", (e) => {
    const open = (e as ToggleEvent).newState === "open";
    button.setAttribute("aria-expanded", String(open));
    if (!open) return;
    // ボタンの下に、右端をそろえて出す
    const r = button.getBoundingClientRect();
    menu.style.top = `${r.bottom + 4}px`;
    menu.style.left = `${Math.max(8, r.right - menu.offsetWidth)}px`;
    items()[0]?.focus();
  });
  // 選んだら閉じる
  menu.addEventListener("click", (e) => {
    if ((e.target as Element).closest("button")) menu.hidePopover();
  });
  menu.addEventListener("keydown", (e) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (d !== 0) {
      e.preventDefault();
      list[(i + d + list.length) % list.length]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      list[e.key === "Home" ? 0 : list.length - 1]?.focus();
    }
  });
}

// ---- 画面の大きさ・表示方法 ----

// 画面の大きさ：候補から選ぶ。「その他」を選ぶと、幅と高さを数字で入れる
const sizeSelect = $<HTMLSelectElement>("size");
const sizeWidth = $<HTMLInputElement>("size-width");
const sizeHeight = $<HTMLInputElement>("size-height");
sizeWidth.min = String(LIMITS.minWindowWidth);
sizeWidth.max = String(LIMITS.maxWindowWidth);
sizeHeight.min = String(LIMITS.minWindowHeight);
sizeHeight.max = String(LIMITS.maxWindowHeight);
let sizeCustomChosen = false;
function renderSize(): void {
  const s = game.settings;
  const value = `${s.windowWidth}x${s.windowHeight}`;
  const preset = [...sizeSelect.options].some((o) => o.value === value);
  const custom = sizeCustomChosen || !preset;
  sizeSelect.value = custom ? "custom" : value;
  $("size-custom").hidden = !custom;
  if (document.activeElement !== sizeWidth) sizeWidth.value = String(s.windowWidth);
  if (document.activeElement !== sizeHeight) sizeHeight.value = String(s.windowHeight);
}
sizeSelect.addEventListener("change", () => {
  sizeCustomChosen = sizeSelect.value === "custom";
  if (sizeCustomChosen) {
    renderSize();
    sizeWidth.focus();
    return;
  }
  const [width, height] = sizeSelect.value.split("x").map(Number);
  game.updateSettings({ windowWidth: width, windowHeight: height });
});
for (const input of [sizeWidth, sizeHeight]) {
  // 入れ終えたら（欄を離れる・Enter）合わせる。範囲の外は丸める
  input.addEventListener("change", () => {
    const size = parseSize(`${sizeWidth.value}x${sizeHeight.value}`);
    if (size) game.updateSettings({ windowWidth: size.width, windowHeight: size.height });
    sizeWidth.value = String(game.settings.windowWidth);
    sizeHeight.value = String(game.settings.windowHeight);
  });
}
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
    await broadcast.open(kind);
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
  const s = game.settings as unknown as Record<string, unknown>;
  // 名前の付いた欄は、同じ名前の設定の値を入れる
  for (const el of settingsForm.elements) {
    const input = el as HTMLInputElement;
    if (!input.name || !(input.name in s)) continue;
    const v = s[input.name];
    // 「透過」は色の欄では表せないので、欄は前の色のままにする（ボタンの押された印で示す）
    if (input.name === "chromaColor" && v === CHROMA_TRANSPARENT) continue;
    if (input.type === "checkbox") input.checked = Boolean(v);
    else input.value = String(v);
  }
  $("opacity-value").textContent = game.settings.bottomGridOpacity.toFixed(2);
  renderChromaPresets();
}

/** クロマキーの色のボタンに、選んでいる印を付ける */
function renderChromaPresets(): void {
  for (const b of document.querySelectorAll<HTMLButtonElement>(".chroma-preset")) {
    b.setAttribute("aria-pressed", String(b.dataset.chroma === game.settings.chromaColor));
  }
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
  if (tab.id === "tab-records") void renderRecordsSummary();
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
for (const b of document.querySelectorAll<HTMLButtonElement>(".chroma-preset")) {
  b.addEventListener("click", () => {
    const color = b.dataset.chroma;
    if (!color) return;
    game.updateSettings({ chromaColor: color });
    if (color !== CHROMA_TRANSPARENT) $<HTMLInputElement>("chroma-color").value = color;
    renderChromaPresets();
  });
}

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
  // 選択肢は、数字なら数として、そうでなければ文字のまま（紙吹雪の量など）
  const v: unknown =
    t.type === "checkbox"
      ? t.checked
      : t.type === "range" || (t.tagName === "SELECT" && /^\d+(\.\d+)?$/.test(t.value))
        ? Number(t.value)
        : t.value;
  game.updateSettings({ [t.name]: v } as Partial<Settings>);
  if (t.name === "chromaColor") renderChromaPresets();
  if (t.name === "bottomGridOpacity") $("opacity-value").textContent = Number(t.value).toFixed(2);
});
$("help").addEventListener("click", () => window.open("./help.html", "_blank", "noopener"));
// 採点・記録ツール（別のタブ。play/records.html）
for (const id of ["open-records-tool", "results-tool", "settings-records-tool"]) {
  $(id).addEventListener("click", () => window.open("./records.html", "namatyping-records"));
}
$("settings").addEventListener("click", () => {
  fillSettingsForm();
  sizeCustomChosen = false;
  renderSize();
  renderDependentSettings();
  if ($("tab-records").getAttribute("aria-selected") === "true") void renderRecordsSummary();
  $<HTMLDialogElement>("settings-dialog").showModal();
});

// ---- ダイアログ：採点結果 ----

let selectedUser: User | null = null;
// 表は別ウィンドウに移ることがある（そのあいだは document から探せない）ので、先に取っておく
const resultsCaption = $("results-caption");
const rankBody = $("rank-body");
const resultBody = $("result-body");
function renderResults(): void {
  const count = game.songResults.length;
  // 採点を終えた曲の情報を出す（セットリストで次の曲を読み込んでいても、その曲ではなく）
  const song = game.scoredSong;
  const parts = [song?.title || "（曲名なし）", `${count} 人`];
  if (song?.difficulty) parts.push(`難易度 ${stars(song.difficulty.level)}（1 秒に ${song.difficulty.speed} 文字）`);
  if (song?.best) parts.push(`この曲の最高点 ${song.best.score}点（${song.best.name}）`);
  resultsCaption.textContent = count === 0 ? "まだ採点結果はありません" : parts.join("・");
  rankBody.replaceChildren(
    ...game.songResults.map((u) => {
      const tr = document.createElement("tr");
      for (const v of [u.rank ?? "", u.score, u.name, u.previousRank ?? "", u.totalScore, u.record?.bestBefore ?? ""]) {
        const td = document.createElement("td");
        td.textContent = String(v);
        tr.append(td);
      }
      // 1〜3 位のカップと、前回順位と比べた上がり下がり
      const cup = cupSvg(u.rank);
      if (cup) tr.cells[0].prepend(cup);
      const change = rankChangeElement(u.rank, u.previousRank);
      if (change) tr.cells[3].append(" ", change);
      // 記録の更新（自己ベスト・この曲の最高点）
      const r = u.record;
      if (r?.newSongBest || r?.newBest) {
        const b = document.createElement("span");
        b.className = `rec-badge ${r.newSongBest ? "rec-song" : "rec-self"}`;
        b.textContent = r.newSongBest ? "最高点" : "更新";
        b.title = r.newSongBest ? "この曲の最高点を更新しました" : "自己ベストを更新しました";
        tr.cells[5].append(" ", b);
      }
      tr.tabIndex = 0;
      tr.classList.toggle("selected", u === selectedUser);
      const select = () => {
        selectedUser = u;
        renderResults();
      };
      tr.addEventListener("click", select);
      tr.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          select();
        }
      });
      return tr;
    }),
  );
  resultBody.replaceChildren(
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
  if ($<HTMLDialogElement>("results-dialog").open || resultsWindow.isOpen) {
    if (selectedUser && !game.songResults.includes(selectedUser)) selectedUser = null;
    renderResults();
    renderPublish();
  }
});
$("results").addEventListener("click", () => {
  if (!resultsWindow.isOpen) selectedUser = null;
  renderResults();
  renderPublish();
  if (!published) {
    $("publish-note").textContent = isDemoScored() ? DEMO_NOTE : PUBLISH_NOTE;
    $("publish-note").classList.remove("error");
  }
  $<HTMLDialogElement>("results-dialog").showModal();
});

// 順位と判定の表を別ウィンドウに出す（Web 版で追加。配信ソフトでそのウィンドウを映せる）
const resultsWindow = new ResultsWindow($("results-content"), $("results-home"), (open) => {
  $("results-away").hidden = !open;
  $("results-home").hidden = open;
  const b = $("results-popout");
  b.setAttribute("aria-pressed", String(open));
  b.lastChild!.textContent = open ? "別ウィンドウを閉じる" : "別ウィンドウで表示";
});
$("results-popout").addEventListener("click", async () => {
  if (resultsWindow.isOpen) {
    resultsWindow.close();
    return;
  }
  try {
    await resultsWindow.open();
  } catch (e) {
    publishMessage(e instanceof Error ? e.message : String(e), true);
  }
});
$("results-return").addEventListener("click", () => resultsWindow.close());

// ---- 記録のクリア（Web 版で追加） ----

const confirmDialog = $<HTMLDialogElement>("confirm-dialog");
/** 確かめる。「はい」なら true */
function confirmAction(title: string, message: string, ok: string): Promise<boolean> {
  $("confirm-title").textContent = title;
  $("confirm-message").textContent = message;
  $("confirm-ok").textContent = ok;
  confirmDialog.returnValue = "";
  confirmDialog.showModal();
  return new Promise((resolve) => {
    confirmDialog.addEventListener("close", () => resolve(confirmDialog.returnValue === "ok"), { once: true });
  });
}
async function clearRecords(): Promise<void> {
  if (game.playing || !game.hasRecords) return;
  const ok = await confirmAction(
    "記録をクリアしますか？",
    "全員の前回順位と、通しの合計点数を消します。今の曲の点数と順位は残ります。次の曲からは、前回順位も合計点数もなしで数え直します。消した記録は元に戻せません。",
    "クリア",
  );
  if (!ok) return;
  game.clearRecords();
  game.setStatus("記録をクリアしました。次の曲から数え直します");
}
$("clear-records").addEventListener("click", () => void clearRecords());
// ---- 採点結果の公開（Web 版で追加） ----

let published: { id: string; url: string } | null = null;
/** 自動の公開（src/autoPublish.ts）。番組に接続して 1 回公開した放送では、曲を終えるたびに公開する */
const autoPublish = new AutoPublish<PublishJob>();
/** QR コードを出していたか。自動で公開したら、次の曲の結果でも出す */
let qrWanted = false;
/** 採点結果の公開リクエスト送信中（ランキング表示の更新でボタンが再度押せないようにする） */
let publishing = false;
const PUBLISH_NOTE = $("publish-note").textContent ?? "";
/** 公開の結果を知らせる。ダイアログの下のステータスバーは見えないので、ダイアログの中にも出す */
function publishMessage(message: string, isError = false): void {
  game.setStatus(message);
  $("publish-note").textContent = message;
  $("publish-note").classList.toggle("error", isError);
}
let playedAt = new Date();
game.on("state", () => {
  // ランキングを出し終える前に次の曲を始めたら、預かっていた前の曲の自動の公開をここで送る
  if (game.playing) flushAutoPublish();
  // 新しく曲を始めたら、前の曲の公開状態は表示しない
  if (game.playing && published) {
    published = null;
    screen.setResultsQr(null);
    renderPublish();
  }
  if (game.playing) playedAt = new Date();
});

/** デモの採点結果か（サーバーには送らず、このブラウザの中だけで公開したことにする） */
const isDemoResult = () => game.lyrics?.source.label === DEMO_LABEL;
/** 採点を終えた曲（公開する曲）がデモか。次の曲を読み込んでいても、採点した曲で決める */
const isDemoScored = () => game.scoredSong?.lyrics.source.label === DEMO_LABEL;
const DEMO_NOTE = "デモの採点結果は、サーバーには送らず、このブラウザの中だけで公開の流れを試せます（ログインは要りません）。参加者が見るページ・QR コードも、ふだんと同じように出ます。";

function renderPublish(): void {
  const canPublish = !game.playing && game.songResults.length > 0;
  $<HTMLButtonElement>("publish-results").disabled = !canPublish || !!published || publishing;
  $<HTMLButtonElement>("clear-records").disabled = game.playing || !game.hasRecords;
  $("publish-url").hidden = !published;
  const link = $<HTMLAnchorElement>("publish-link");
  link.href = published?.url ?? "";
  link.textContent = published?.url ?? "";
  $("show-qr").setAttribute("aria-pressed", String(screen.resultsQrShown));
  const program = publishProgram();
  $("auto-publish-row").hidden = !program || isDemoScored();
  $<HTMLInputElement>("auto-publish").checked = autoPublish.isOn(program);
}

/** 採点を終えた曲で、歌詞の行が出る、曲の中の時間（秒） */
function lineTime(lineIndex: number | undefined): number | null {
  const lyrics = game.scoredSong?.lyrics;
  const line = lineIndex === undefined ? undefined : lyrics?.lines[lineIndex];
  return line && lyrics ? Math.max(0, Math.round((line.timePosition + lyrics.offset) * 10) / 10) : null;
}

/** 公開する採点結果（名前・点数・判定の履歴。コメントとユーザー ID は含めない） */
function resultsData() {
  return {
    title: game.scoredSong?.title ?? "",
    playedAt: playedAt.toISOString(),
    ranking: game.songResults.map((u) => ({
      rank: u.rank,
      name: u.name,
      score: u.score,
      previousRank: u.previousRank,
      totalScore: u.totalScore,
      // コメントは送らない（歌詞をサーバーに置かないため）。代わりに歌詞の何行目・何語目か、その行の時間を送る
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

/**
 * 放送の合計ランキングで同じ名前の別の人を分けるための仮 ID を、resultsData() のランキングと同じ順で作る（src/participantId.ts）。
 * 作るのに使う値（salt）はこのブラウザから出さない
 */
function participantIds(program: string): Promise<string[]> {
  const salt = programSalt(program);
  return Promise.all(game.songResults.map((u) => participantId(salt, u.id)));
}

/** 公開する番組：曲を流した番組（流したあとで配信を終えて公開しても、その放送にまとまるように。途中で接続したなら今の番組） */
function publishProgram(): string {
  return currentPlay?.program || (receiver && game.connected ? connectedProgram : "");
}

/** 公開して送る中身。採点した時点で作るので、あとで送っても次の曲の内容は混ざらない */
interface PublishJob {
  playId: string | null;
  program: string | undefined;
  data: ReturnType<typeof resultsData>;
  pids: Promise<string[] | null>;
}

function makePublishJob(): PublishJob {
  const program = publishProgram() || undefined;
  // 放送にまとまるときは、合計ランキング用の仮 ID を付ける（resultsData() と同じ時点の参加者で作る）。
  // 作れなかったら（localStorage や crypto.subtle が使えないなど）仮 ID なしで公開する。合計ランキングは名前でまとめる
  let pids: Promise<string[] | null> = Promise.resolve(null);
  try {
    if (program) pids = participantIds(program).catch(() => null);
  } catch {
    // 仮 ID なし
  }
  return { playId: currentPlay?.id ?? null, program, data: resultsData(), pids };
}

/** 「参加者に公開」を押した */
async function publishResults(): Promise<void> {
  if (publishing || published) return;
  if (isDemoScored()) {
    publishDemo();
    renderPublish();
    return;
  }
  if (!loggedIn) {
    publishMessage("採点結果を公開するには、ニコニコにログインしてください", true);
    return;
  }
  // 自動の公開を待っている分は送らない（同じ曲を 2 度公開しない）
  autoPublish.clear();
  await sendPublish(makePublishJob(), false);
}

/**
 * 採点結果をサーバーに送って公開する。auto は自動の公開。
 * 番組 ID も送る。サーバーは同じ放送の結果をまとめるのに使い、番組 ID そのものは保存しない
 */
async function sendPublish(job: PublishJob, auto: boolean): Promise<void> {
  if (publishing) return;
  const sameSong = () => !game.playing && (currentPlay?.id ?? null) === job.playId;
  if (auto && !loggedIn) {
    game.setStatus(`「${job.data.title}」の採点結果を自動で公開できませんでした（ニコニコにログインしてください）`);
    return;
  }
  publishing = true;
  renderPublish();
  try {
    const ids = await job.pids;
    const data = job.data;
    if (ids) data.ranking.forEach((r, i) => Object.assign(r, { pid: ids[i] }));
    const res = await fetch("/play/api/results", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...data, program: job.program }),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; url?: string; error?: string };
    if (!res.ok || !body.id || !body.url) throw new Error(body.error ?? `公開できませんでした（${res.status}）`);
    const how = auto ? "自動で公開しました" : "公開しました";
    if (!sameSong()) {
      // 送っている間に次の曲を始めた。公開はできているので、URL だけ知らせる（この曲の表示には出さない）
      game.setStatus(`前の曲「${data.title}」の採点結果を${how}: ${body.url}`);
      return;
    }
    published = { id: body.id, url: body.url };
    if (auto) {
      if (qrWanted) screen.setResultsQr(body.url);
      publishMessage(`「${data.title}」の採点結果を自動で公開しました: ${body.url}`);
    } else if (autoPublish.published(job.program)) {
      publishMessage("採点結果を公開しました。この URL を参加者に知らせてください（30 日で消えます）。この放送では、次の曲から、曲を終えるたびに自動で公開します");
    } else {
      publishMessage("採点結果を公開しました。この URL を参加者に知らせてください（30 日で消えます）");
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (auto) game.setStatus(`「${job.data.title}」の採点結果を自動で公開できませんでした（${message}）`);
    if (!sameSong()) return;
    publishMessage(auto ? `採点結果を自動で公開できませんでした（${message}）` : message, true);
  } finally {
    publishing = false;
    renderPublish();
    // 送っている間に、次の曲の自動の公開を預かっていたら送る（ランキングを出している間は、出し終えてから）
    if (!game.rankingInProgress) flushAutoPublish();
  }
}

// ---- 自動の公開（src/autoPublish.ts） ----

/** 曲を採点した。自動で公開する放送なら中身を預かり、ランキングを出し終えたら送る */
function queueAutoPublish(): void {
  const program = publishProgram();
  if (!autoPublish.isOn(program) || isDemoScored() || game.songResults.length === 0 || published) return;
  autoPublish.hold(makePublishJob());
  if (!game.rankingInProgress) flushAutoPublish();
}
function flushAutoPublish(): void {
  // ほかの公開を送っている間は預かったままにして、送り終えてから送る（sendPublish の finally）
  if (publishing) return;
  const job = autoPublish.take();
  if (job) void sendPublish(job, true);
}
game.on("rankingEnd", flushAutoPublish);
$<HTMLInputElement>("auto-publish").addEventListener("change", (e) => {
  const program = publishProgram();
  const on = (e.target as HTMLInputElement).checked;
  autoPublish.set(program, on);
  publishMessage(on ? "この放送では、次の曲から、曲を終えるたびに採点結果を自動で公開します" : "自動の公開をやめました");
  renderPublish();
});

async function unpublishResults(): Promise<void> {
  if (!published) return;
  if (published.id === DEMO_ID) {
    try {
      localStorage.removeItem(DEMO_RESULTS_KEY);
    } catch {
      // 保存できないブラウザでは、もともと置いていない
    }
    published = null;
    screen.setResultsQr(null);
    publishMessage("デモの採点結果の公開をやめました");
    renderPublish();
    return;
  }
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
const DEMO_ID = "demo";
/** デモの公開。サーバーには送らず、このブラウザに置いて、結果のページ（/play/r/demo）で読む */
function publishDemo(): void {
  const now = new Date();
  const preview = { ...resultsData(), createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 30 * 86400000).toISOString() };
  try {
    localStorage.setItem(DEMO_RESULTS_KEY, JSON.stringify(preview));
  } catch {
    publishMessage("デモの採点結果を公開できませんでした（ブラウザに保存できません）", true);
    return;
  }
  published = { id: DEMO_ID, url: new URL(DEMO_RESULTS_PATH, location.origin).href };
  publishMessage("デモの採点結果を、このブラウザの中だけで公開しました。ふだんはこの URL を参加者に知らせます");
}

// ---- 演出：紙吹雪と効果音（Web 版で追加） ----

const sounds = new SoundBoard(typeof indexedDB === "undefined" ? null : indexedDbStore());
void sounds.init().then(renderSoundList);
// ブラウザは、クリックなどの操作のあとでないと音を出させない。最初の操作で音を出せるようにしておく
for (const type of ["pointerdown", "keydown"]) document.addEventListener(type, () => sounds.unlock(), { once: true, capture: true });

type EffectId = "confetti" | SoundId;
const EFFECT_KEYS: Record<string, EffectId> = { "1": "confetti", "2": "cheer", "3": "applause", "4": "drumroll", "5": "fanfare" };
function runEffect(id: EffectId): void {
  if (id === "confetti") screen.celebrate();
  else void sounds.play(id).catch((e) => game.setStatus(`効果音を鳴らせませんでした: ${e instanceof Error ? e.message : e}`));
}
for (const b of document.querySelectorAll<HTMLButtonElement>("#effects-bar [data-effect]")) {
  b.addEventListener("click", () => runEffect(b.dataset.effect as EffectId));
}
$("effects-stop").addEventListener("click", () => sounds.stopAll());
const effectVolume = $<HTMLInputElement>("effect-volume");
effectVolume.addEventListener("input", () => game.updateSettings({ effectVolume: Number(effectVolume.value) / 100 }));
$("effects-settings").addEventListener("click", () => {
  $("settings").click();
  selectSettingsTab($<HTMLButtonElement>("tab-effects"));
});

/** 数字キーで演出を出す。文字を打っている欄・ダイアログでは効かない（押し間違えを防ぐ） */
function effectShortcut(e: KeyboardEvent): void {
  if (!game.settings.effectShortcuts || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
  const id = EFFECT_KEYS[e.key];
  if (!id) return;
  const t = e.target as HTMLElement | null;
  if (t?.closest("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
  e.preventDefault();
  runEffect(id);
}
document.addEventListener("keydown", effectShortcut);

// ランキングの自動の演出：出し始めにドラムロール、1 位でファンファーレと紙吹雪
let firstPlaceCelebrated = false;
game.on("rankingStart", () => {
  firstPlaceCelebrated = false;
  if (game.settings.autoDrumroll && game.rankingQueueLength > 0) runEffect("drumroll");
});
game.on("reveal", () => {
  const u = game.lastRevealed;
  // 下位から出すときは、同率 1 位が多くてまとめ行・人数行に 1 位が含まれても、1 位を出し終えるまで待つ
  if (firstPlaceCelebrated || !u || game.displayRank(u) !== 1 || (game.reverseRank && game.rankingQueueLength > 0)) return;
  firstPlaceCelebrated = true;
  sounds.stop("drumroll");
  if (game.displayScore(u) <= 0) return;
  if (game.settings.autoFanfare) runEffect("fanfare");
  if (game.settings.autoConfetti) runEffect("confetti");
});
game.on("rankingEnd", () => sounds.stop("drumroll"));
game.on("state", () => {
  if (game.playing) sounds.stop("drumroll");
});

/** 設定の「演出」タブの、効果音ごとの行（試聴・差し替え・元に戻す） */
function renderSoundList(): void {
  const list = $("sound-list");
  list.replaceChildren(
    ...SOUND_IDS.map((id) => {
      const row = document.createElement("div");
      row.className = "sound-row";
      const name = document.createElement("span");
      name.className = "sound-name";
      name.textContent = SOUND_LABELS[id];
      const state = document.createElement("span");
      state.className = "sound-state";
      const custom = sounds.customName(id);
      state.textContent = custom ?? "合成した音";
      if (custom) state.title = custom;
      const play = document.createElement("button");
      play.type = "button";
      play.textContent = "試聴";
      play.addEventListener("click", () => runEffect(id));
      const choose = document.createElement("button");
      choose.type = "button";
      choose.textContent = "ファイルを選ぶ";
      choose.addEventListener("click", () => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "audio/*";
        input.addEventListener("change", async () => {
          const file = input.files?.[0];
          if (!file) return;
          try {
            await sounds.setCustom(id, file);
            game.setStatus(`「${SOUND_LABELS[id]}」を「${file.name}」に差し替えました`);
          } catch {
            game.setStatus(`「${file.name}」は、このブラウザで鳴らせない音声ファイルです`);
          }
          renderSoundList();
        });
        input.click();
      });
      const reset = document.createElement("button");
      reset.type = "button";
      reset.textContent = "元に戻す";
      reset.disabled = !custom;
      reset.addEventListener("click", async () => {
        await sounds.clearCustom(id);
        renderSoundList();
      });
      row.append(name, state, play, choose, reset);
      return row;
    }),
  );
}

// ---- デモ（Web 版で追加） ----

/** デモの曲を読み込んだときの、ダミーの参加者の人数（ほかの曲を読み込んでいれば使わない） */
let demoCount = 8;
/** 再生中のデモ。デモの曲を「開始」したときに作り、終了したら消す */
let demoRun: DemoRun | null = null;
const demoDialog = $<HTMLDialogElement>("demo-dialog");
$("demo").addEventListener("click", () => {
  $<HTMLButtonElement>("demo-start").disabled = game.playing || screen.countingDown;
  demoDialog.showModal();
});
$("demo-start").addEventListener("click", () => {
  demoDialog.close();
  void loadDemo(Number($<HTMLSelectElement>("demo-count").value));
});

/** デモの曲を読み込むだけ。始めるのは、ふだんと同じ「開始」 */
async function loadDemo(count: number): Promise<void> {
  if (game.playing || screen.countingDown) return;
  await openSource(sourceFromFiles(demoFiles(), DEMO_LABEL));
  if (!isDemoResult()) return;
  demoCount = count;
  game.setStatus(`デモの曲を読み込みました。「開始」を押すと、ダミーの参加者 ${count} 人が歌詞を打ちます（ニコニコには接続しません）`);
}

game.on("state", () => {
  if (game.playing && !demoRun && isDemoResult()) {
    // デモの曲を開始した（何回目でも）。参加者は曲の位置に合わせて打つ
    demoRun = new DemoRun(game, demoCount);
    demoRun.start();
    game.setStatus(`デモ：${demoCount} 人の参加者が打っています（ニコニコには接続していません）`);
  } else if (!game.playing && demoRun) {
    // 終了した。採点結果は自動では開かない（ふだんの曲と同じ。配信に映るものは配信者が選んで出す）
    demoRun = null;
    game.setStatus("デモが終わりました。「採点結果」で、ふだんと同じ結果の画面を見られます");
  }
});
setInterval(() => {
  if (demoRun && game.playing) demoRun.tick(player.position);
}, 50);
$("show-qr").addEventListener("click", () => {
  if (!published) return;
  const show = !screen.resultsQrShown;
  qrWanted = show;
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
  const text = toTsv(game.songResults.map((u) => [u.rank, u.score, u.name, u.id]));
  try {
    await navigator.clipboard.writeText(text);
    game.setStatus("採点結果をコピーしました");
  } catch {
    game.setStatus("クリップボードへのコピーに失敗しました");
  }
});

// ---- ダイアログ：置換後歌詞表示 ----

function drawReplacedLyricsView(): void {
  const lyrics = game.lyrics;
  if (!lyrics) return;
  const onlyUnreplaced = $<HTMLInputElement>("lyrics-only-unreplaced").checked;
  const missingCount = countUnreplacedWords(lyrics.lines);
  const summary = $("lyrics-unreplaced-summary");
  summary.textContent = missingCount > 0 ? `置換漏れ候補（漢字が残っている語）: ${missingCount} 語` : "漢字が残っている語はありません";
  summary.classList.toggle("has-missing", missingCount > 0);
  $<HTMLButtonElement>("copy-missing-repl").disabled = missingCount === 0;

  const nodes: HTMLElement[] = [];
  for (const line of lyrics.lines) {
    for (const y of line.yomi) {
      const missing = hasUnreplacedKanji(y);
      if (onlyUnreplaced && !missing) continue;
      const span = document.createElement("span");
      span.className = missing ? "lyrics-line lyrics-unreplaced" : "lyrics-line";
      if (missing) {
        for (const seg of splitKanjiSegments(y)) {
          if (seg.kanji) {
            const mark = document.createElement("mark");
            mark.textContent = seg.text;
            span.append(mark);
          } else {
            span.append(seg.text);
          }
        }
      } else {
        span.textContent = y;
      }
      nodes.push(span);
    }
  }
  $("lyrics-text").replaceChildren(...nodes);
  $("lyrics-dialog-title").textContent = lyrics.title;
}

async function renderReplacedLyrics(reload = true): Promise<void> {
  const lyrics = game.lyrics;
  if (!lyrics) return;
  if (reload && !game.playing && !screen.countingDown) {
    const r = await readLyricsFiles(lyrics); // 置換ファイル・歌詞を読み直す（編集を反映する）
    if (!r.ok && r.message) alert(r.message);
    if (r.ok) {
      game.difficulty = difficulty(lyrics);
      void refreshSongRecord();
      game.emit("lyrics");
    }
  }
  drawReplacedLyricsView();
}
$("show-lyrics").addEventListener("click", async () => {
  await renderReplacedLyrics(!game.playing && !screen.countingDown);
  $<HTMLDialogElement>("lyrics-dialog").showModal();
});
$("reload-lyrics").addEventListener("click", () => void renderReplacedLyrics(true));
$("lyrics-only-unreplaced").addEventListener("change", () => drawReplacedLyricsView());
$("copy-missing-repl").addEventListener("click", async () => {
  const lyrics = game.lyrics;
  if (!lyrics) return;
  const template = missingReplTemplate(lyrics.lines);
  if (!template) return;
  try {
    await navigator.clipboard.writeText(template);
    game.setStatus("未登録の漢字をコピーしました（.repl.txt に貼り付けて読みを足せます）");
  } catch {
    game.setStatus("クリップボードへのコピーに失敗しました");
  }
});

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
  $("conn-text").textContent = connected ? `接続中: ${connectedProgram}` : reconnectingText || (connecting ? "接続しています…" : "未接続");
  set("open", !game.playing && !screen.countingDown);
  set("open-files", !game.playing && !screen.countingDown);
  set("play", game.canPlay && player.hasAudio && !screen.countingDown);
  set("stop", game.playing || screen.countingDown);
  set("show-lyrics", game.loaded);
  set("reload-lyrics", game.loaded && !game.playing && !screen.countingDown);
  // セットリストは、再生中かどうかで押せるボタンが変わるときだけ描き直す
  const setlistKey = `${game.playing}:${screen.countingDown}:${game.loaded}`;
  if (setlistKey !== lastSetlistKey) {
    lastSetlistKey = setlistKey;
    setlist.render();
  }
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
  $("toggle-single").setAttribute("aria-checked", String(s.showSinglePlayBar));
  $("toggle-test").setAttribute("aria-checked", String(s.showTestBar));
  $("toggle-panel").setAttribute("aria-pressed", String(s.showControlPanel));
  $("toggle-effects").setAttribute("aria-pressed", String(s.showEffectsBar));
  $("toggle-setlist").setAttribute("aria-pressed", String(s.showSetlist));
  $("setlist-panel").hidden = !s.showSetlist;
  $("effects-bar").hidden = !s.showEffectsBar;
  $("effects-bar").classList.toggle("shortcuts", s.effectShortcuts);
  sounds.volume = s.effectVolume;
  if (document.activeElement !== effectVolume) effectVolume.value = String(Math.round(s.effectVolume * 100));
  $("single-input").style.fontSize = `${s.singlePlayTextBoxFontSize}px`;
  renderSize();
  $<HTMLSelectElement>("stretch").value = s.mediaStretch;
  renderDependentSettings();
  for (const p of fontPickers) p.render();
}

/** 親の設定がオフのとき、連動して効かなくなる子項目を無効にする */
function renderDependentSettings(): void {
  const s = game.settings;
  const download = settingsForm.elements.namedItem("downloadPlays") as HTMLInputElement | null;
  if (download) download.disabled = !s.savePlays;
  const hideRatio = settingsForm.elements.namedItem("liveTopHideRatio") as HTMLSelectElement | null;
  if (hideRatio) hideRatio.disabled = !s.showLiveTop;
  for (const el of document.querySelectorAll<HTMLInputElement | HTMLButtonElement>("#chroma-color-row input, #chroma-color-row button")) {
    el.disabled = !s.separateMedia;
  }
}

renderSettings();
renderButtons();
game.showVersionInformation();

// 開発時の確認用
// ---- 曲ごとの記録（Web 版で追加） ----

const records: RecordStore | null = typeof indexedDB === "undefined" ? null : indexedDbRecords();
/** テストの入力（生主・User 1〜5）のユーザー ID。記録しない */
const isInjectedUser = (id: string) => /^[0-5]$/.test(id);

/** 読み込んだ曲のキーを決め、この曲の記録（最高点）を読む */
async function refreshSongRecord(): Promise<void> {
  const lyrics = game.lyrics;
  if (!lyrics) return;
  const key = await songKey(lyrics).catch(() => null);
  if (game.lyrics !== lyrics) return;
  const rec = key && records && !isDemoResult() ? await records.get(key).catch(() => null) : null;
  game.setSongRecord(key, rec?.best ? { name: rec.best.name, score: rec.best.score, plays: rec.plays } : null);
}

/** 曲のランキングを出すときに、今回の点数を記録する（番組に接続して遊んだときだけ） */
let recordedResults: unknown[] | null = null;
async function recordPlay(force = false): Promise<void> {
  // 待っている間に次の曲を読み込むことがある（セットリストの「終了して次の曲へ」）ので、採点した曲の情報を使う
  const scored = game.scoredSong;
  const key = scored?.songKey;
  if (!records || !scored || !key || !game.settings.recordScores || isDemoScored()) return;
  const connectedAtPlay = !!currentPlay?.program || (!!receiver && game.connected);
  if (!force && !connectedAtPlay) return;
  // 同じ回を 2 度記録しない（songResults は曲を流すたびに作り直す）
  const snapshot = [...game.songResults];
  if (recordedResults && recordedResults.length === snapshot.length && recordedResults.every((u, i) => u === snapshot[i])) return;
  const results = snapshot.filter((u) => !isInjectedUser(u.id)).map((u) => ({ userId: u.id, name: u.name, score: u.score }));
  if (results.length === 0) return;
  recordedResults = snapshot;
  const title = scored.title;
  try {
    const before = await records.get(key);
    const { record, outcomes } = applyPlay(before, { key, title }, results, new Date().toISOString());
    await records.put(record);
    const best = record.best ? { name: record.best.name, score: record.best.score, plays: record.plays } : null;
    // 同じ曲を読み込み直していれば、画面の曲の紹介の最高点も新しくする
    if (game.songKey === key) game.setSongRecord(key, best);
    // 待っている間に次の曲を流し始めていたら、その採点結果には印を付けない
    if (game.scoredSong !== scored) return;
    game.setRecordOutcomes(outcomes);
    game.setScoredSongBest(scored, best);
  } catch (e) {
    game.setStatus(`点数を記録できませんでした（${e instanceof Error ? e.message : String(e)}）`);
  }
}
game.on("songScored", () => {
  void recordPlay();
  void savePlay();
  queueAutoPublish();
});
game.on("state", () => {
  if (game.playing) recordedResults = null;
});

// ---- 1 曲ごとの採点結果の保存（Web 版で追加。src/plays.ts） ----

const plays = typeof indexedDB === "undefined" ? null : indexedDbPlays();
/**
 * 今流している（最後に流した）曲の採点結果の保存先。曲を流し始めるたびに作り直す。
 * program は流し始めたときに接続していた番組（採点結果を公開するとき、同じ放送の結果をまとめるのに使う）
 */
let currentPlay: { id: string; startedAt: string; downloaded: boolean; program: string; programTitle: string } | null = null;
let wasPlaying = false;
game.on("state", () => {
  if (game.playing && !wasPlaying) {
    const now = new Date();
    currentPlay = {
      id: `${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      startedAt: now.toISOString(),
      downloaded: false,
      program: receiver && game.connected ? connectedProgram : "",
      programTitle: receiver && game.connected ? connectedProgramTitle : "",
    };
  }
  wasPlaying = game.playing;
});

/** 曲を終えて採点したときに、採点結果を保存する（番組に接続して遊んだ曲と、デモ）。同じ回は上書きする */
async function savePlay(force = false): Promise<void> {
  const cur = currentPlay;
  const scored = game.scoredSong;
  if (!plays || !cur || !scored || !game.settings.savePlays) return;
  const demo = isDemoScored();
  const programId = demo ? DEMO_PROGRAM : cur.program || (receiver && game.connected ? connectedProgram : "");
  const programTitle = demo ? "デモ" : cur.programTitle || (receiver && game.connected ? connectedProgramTitle : "");
  if (!force && !demo && !programId) return;
  const results: PlayEntry[] = game.songResults
    .filter((u) => !isInjectedUser(u.id))
    .map((u) => {
      const count = (r: Rating) => u.scoringResults.filter((s) => s.rating === r).length;
      return {
        rank: u.rank,
        userId: u.id,
        name: u.name,
        score: u.score,
        great: count(Rating.Great),
        good: count(Rating.Good),
        skip: count(Rating.Skip),
        none: count(Rating.None),
      };
    });
  if (results.length === 0) return;
  const log: PlayLog = {
    id: cur.id,
    startedAt: cur.startedAt,
    savedAt: new Date().toISOString(),
    programId,
    programTitle,
    songKey: scored.songKey,
    title: scored.title,
    level: scored.difficulty?.level ?? null,
    results,
  };
  try {
    await plays.put(log);
  } catch (e) {
    game.setStatus(`採点結果を保存できませんでした（${e instanceof Error ? e.message : String(e)}）`);
    return;
  }
  if (game.settings.downloadPlays && !cur.downloaded) {
    cur.downloaded = true;
    downloadJson(playsFile([log], log.savedAt), playFileName(log));
  }
}

function downloadJson(data: unknown, name: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

async function renderRecordsSummary(): Promise<void> {
  const all = records ? await records.all().catch(() => []) : [];
  const people = new Set(all.flatMap((r) => Object.keys(r.players))).size;
  $("records-summary").textContent = all.length === 0 ? "記録はまだありません" : `${all.length} 曲・${people} 人の記録があります`;
  $<HTMLButtonElement>("records-export").disabled = all.length === 0;
  $<HTMLButtonElement>("records-clear").disabled = all.length === 0;
}
$("records-export").addEventListener("click", async () => {
  if (!records) return;
  const now = new Date();
  const data = exportRecords(await records.all(), now.toISOString());
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
  a.download = `namatyping-records-${now.toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
});
$("records-import").addEventListener("click", () => $<HTMLInputElement>("records-import-input").click());
$<HTMLInputElement>("records-import-input").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || !records) return;
  try {
    const result = await importRecordsFile(file, records);
    const message = importRecordsMessage(result);
    game.setStatus(message);
    $("records-summary").textContent = message;
    await refreshSongRecord();
    // 捨てた曲があるときは、知らせを長めに残す
    setTimeout(() => void renderRecordsSummary(), result.skipped > 0 ? 8000 : 1500);
  } catch (err) {
    $("records-summary").textContent = `読み込めませんでした：${err instanceof Error ? err.message : String(err)}`;
  }
});
$("records-clear").addEventListener("click", async () => {
  if (!records) return;
  const ok = await confirmAction(
    "曲ごとの記録をすべて消しますか？",
    "すべての曲の、参加者の自己ベスト・この曲の最高点・最近の点数を消します。消した記録は元に戻せません。先に「バックアップを書き出す」で、ファイルに残しておくこともできます。",
    "すべて消す",
  );
  if (!ok) return;
  await records.clear();
  await refreshSongRecord();
  await renderRecordsSummary();
  game.setStatus("曲ごとの記録を消しました");
});

// ---- このブラウザのデータをすべて消す（Web 版で追加） ----

let resetting = false;
$("reset-all").addEventListener("click", async () => {
  if (game.playing) {
    game.setStatus("曲を終了してから消してください");
    return;
  }
  const ok = await confirmAction(
    "このブラウザのデータをすべて消しますか？",
    "ニコニコからログアウトし、設定・曲ごとの記録・保存した採点結果・差し替えた効果音・保存したセットリストをすべて消して、ページを読み直します。消したデータは元に戻せません。公開した採点結果はサーバーにあるので消えません（取り消す場合は、先に取り消してください）。",
    "すべて消す",
  );
  if (!ok) return;
  resetting = true;
  broadcast.close();
  resultsWindow.close();
  fontCatalog.stopCaching();
  const { loggedOut } = await resetBrowserData({ storage: localStorage, indexedDB: globalThis.indexedDB ?? null, logout });
  if (loggedOut) location.reload();
  else location.replace(`${location.pathname}?reset=logout-failed`);
});

if (import.meta.env.DEV) Object.assign(window, { __nt: { game, screen, broadcast, player, recordPlay, savePlay } });

// ---- ページを離れる前の確認（Web 版で追加） ----
// 戻る・閉じる・再読み込みで、番組への接続や、今回の通しの成績・配信用ウィンドウが消えてしまうのを防ぐ。
// 文言はブラウザが決める（ページからは変えられない）
window.addEventListener("beforeunload", (e) => {
  if (resetting) return;
  if (game.connected || game.playing || screen.countingDown || broadcast.isOpen || game.hasRecords) e.preventDefault();
});

startAnalytics();
