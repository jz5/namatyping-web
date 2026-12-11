/**
 * 配信用の画面（Windows 版 ScreenControl・WipeTextBlock の移植）
 *
 * 上半分にログ、下半分に歌詞（ワイプ表示）とランキングを出す。背景に画像・動画を表示する。
 * 中身は幅 640 を基準に組み、表示する大きさに合わせて拡大縮小する（WPF の Viewbox と同じ）。
 *
 * 同じ要素をこのページにも、配信用の別ウィンドウにも移して表示できる（mount）。
 * 描画のループは、いま表示しているウィンドウの requestAnimationFrame で回す。
 */
import { ChatSource, type Game, type RecentLyric, type User } from "./core/game";
import { wipeChars, type WipeChar } from "./core/lyrics";
import { CHROMA_TRANSPARENT, COLOR_KEYS, DEFAULT_SETTINGS, LIMITS, normalizeChroma, normalizeColor } from "./core/settings";
import { formatTime } from "./core/text";
import { starParts } from "./core/songInfo";
import { icon, type IconName } from "./icons";
import { qrSvg } from "./qr";
import { Confetti } from "./confetti";
import { cupSvg, rankChangeElement } from "./rankBadge";

const FONT_FAMILY = `"Yu Gothic UI", "Meiryo UI", "Hiragino Sans", "Hiragino Kaku Gothic ProN", system-ui, sans-serif`;

/** 設定したフォント名を CSS の font-family にする。見つからない文字は既定のフォントで出す */
export function fontFamily(name: string): string {
  const n = name.replace(/["\\\n]/g, "").trim();
  return n ? `"${n}", ${FONT_FAMILY}` : FONT_FAMILY;
}

type FontKey = "messageFontSize" | "lyricFontSize" | "rankingFontSize";

export class Screen {
  readonly root: HTMLDivElement;
  readonly video: HTMLVideoElement;
  private readonly image: HTMLImageElement;
  private readonly media: HTMLDivElement;
  private readonly chroma: HTMLDivElement;
  private readonly grid: HTMLDivElement;
  private readonly messagesList: HTMLDivElement;
  private readonly messagesArea: HTMLDivElement;
  private readonly disconnected: HTMLDivElement;
  /** 公開した採点結果の QR コード（Web 版で追加） */
  private readonly qr: HTMLDivElement;
  private readonly bottom: HTMLDivElement;
  private readonly bottomRect: HTMLDivElement;
  private readonly timeBox: HTMLDivElement;
  private readonly lyricsGrid: HTMLDivElement;
  private readonly lyricsList: HTMLDivElement;
  private readonly title: HTMLDivElement;
  private readonly titleText: HTMLSpanElement;
  private readonly songCard: HTMLDivElement;
  private liveTopShown = true;
  private readonly rankingGrid: HTMLDivElement;
  private readonly rankingList: HTMLDivElement;
  private readonly lineCount: HTMLSelectElement;
  private readonly fontButtons: { key: FontKey; d: number; el: HTMLButtonElement }[] = [];
  private readonly toggles: { key: "showNameEntryMessages" | "showPointMessages" | "showFilteredMessages"; el: HTMLButtonElement }[] = [];

  private readonly live: HTMLDivElement;
  private readonly confetti: Confetti;
  private readonly countdown: HTMLDivElement;
  /** カウントダウンのタイマー（どのウィンドウで作ったかも覚え、別ウィンドウへ移しても確実に止められるようにする） */
  private countdownTimer: { win: Window; id: number } | null = null;
  private countdownState: { left: number; done: () => void } | null = null;
  /** 通しのランキングを出したときに、読み込んだ直後の曲紹介よりランキングを優先して見せる */
  private hideIntroForRanking = false;
  private lastLoadedLyrics: Game["lyrics"] = null;

  private lyricViews = new Map<number, LyricView>();
  private topRatio = 0.5;
  private frame = 0;
  private hostWindow: Window = window;
  private lastTime = "";
  private everPlayed = false;
  private imageUrl: string | null = null;

  constructor(private readonly game: Game) {
    const d = document;
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, parent?: HTMLElement) => {
      const e = d.createElement(tag);
      if (cls) e.className = cls;
      parent?.append(e);
      return e;
    };

    this.root = el("div", "nt-screen");
    this.media = el("div", "nt-media", this.root);
    this.image = el("img", "nt-image", this.media);
    this.image.alt = "";
    this.image.hidden = true; // 画像を読み込むまで出さない（src のない img は、壊れた画像の印が出ることがある）
    this.video = el("video", "nt-video", this.media);
    this.video.playsInline = true;
    this.video.hidden = true; // 動画の曲を読み込むまで出さない（MediaPlayer.load で出す）
    this.chroma = el("div", "nt-chroma", this.root);
    const view = el("div", "nt-view", this.root);
    this.grid = el("div", "nt-grid", view);

    // 上：ログ
    this.messagesArea = el("div", "nt-area nt-messages-area", this.grid);
    this.messagesList = el("div", "nt-scroll nt-messages", this.messagesArea);
    this.disconnected = el("div", "nt-disconnected", this.messagesArea);
    this.disconnected.innerHTML = `${WARNING_SVG}<span class="nt-shadow">未接続</span>`;
    const msgBar = el("div", "nt-toolbar", this.messagesArea);
    msgBar.append(
      this.button("trash", "ログを消す", () => game.clearMessages()),
      this.toggle("nameCard", "名前設定のメッセージを表示", "showNameEntryMessages"),
      this.toggle("star", "採点のメッセージを表示", "showPointMessages"),
      this.toggle("comment", "コメントを表示", "showFilteredMessages"),
      this.fontButton("messageFontSize", 1, "nt-gap"),
      this.fontButton("messageFontSize", -1),
    );

    // 区切り（ドラッグで上下の比率を変える）
    const splitter = el("div", "nt-splitter", this.grid);
    this.setupSplitter(splitter);

    // 下：歌詞・ランキング
    this.bottom = el("div", "nt-bottom", this.grid);
    this.bottomRect = el("div", "nt-bottom-rect", this.bottom);
    this.timeBox = el("div", "nt-time nt-shadow", this.bottom);

    this.lyricsGrid = el("div", "nt-area nt-lyrics-grid", this.bottom);
    this.lyricsList = el("div", "nt-lyrics", this.lyricsGrid);
    this.title = el("div", "nt-title", this.lyricsGrid);
    el("span", "nt-title-icon nt-shadow", this.title).textContent = "♪";
    this.titleText = el("span", "nt-title-text nt-shadow", this.title);
    // 曲を流す前の紹介：曲名・難易度・この曲の最高点（Web 版で追加）
    this.songCard = el("div", "nt-song-card nt-shadow", this.lyricsGrid);
    this.songCard.hidden = true;
    const lyrBar = el("div", "nt-toolbar", this.lyricsGrid);
    this.lineCount = el("select", "nt-line-count");
    this.lineCount.title = "表示行数";
    for (let i = 1; i <= LIMITS.maxRecentLyricLineCount; i++) this.lineCount.add(new Option(String(i), String(i)));
    this.lineCount.addEventListener("change", () => game.updateSettings({ recentLyricLineCount: Number(this.lineCount.value) }));
    lyrBar.append(this.fontButton("lyricFontSize", 1), this.fontButton("lyricFontSize", -1), this.lineCount);

    this.rankingGrid = el("div", "nt-area nt-ranking-grid", this.bottom);
    this.rankingList = el("div", "nt-scroll nt-ranking", this.rankingGrid);
    const rankBar = el("div", "nt-toolbar", this.rankingGrid);
    rankBar.append(this.fontButton("rankingFontSize", 1), this.fontButton("rankingFontSize", -1));

    this.qr = el("div", "nt-qr", view);
    this.qr.hidden = true;

    // プレイ中の参加人数と上位 3 人（Web 版で追加）。ログの右上に出す
    this.live = el("div", "nt-live", this.messagesArea);
    this.live.hidden = true;
    // 紙吹雪とカウントダウン（Web 版で追加）。画面全体に重ねる
    this.confetti = new Confetti(el("canvas", "nt-confetti", view));
    this.countdown = el("div", "nt-countdown", view);
    this.countdown.hidden = true;

    game.on("messages", () => this.renderMessages());
    game.on("lyrics", () => this.renderLyrics());
    game.on("ranking", () => this.renderRanking());
    game.on("rankingStart", () => {
      this.hideIntroForRanking = true;
      this.renderSongCard();
    });
    game.on("state", () => this.renderState());
    game.on("settings", () => this.renderSettings());
    game.on("live", () => this.renderLive());
    this.renderSettings();
    this.renderState();
    this.renderMessages();
  }

  /**
   * 画面を container の中に移す（別のウィンドウの要素でもよい）。
   * 動画要素を別のドキュメントへ移すとブラウザが読み込み直すので、再生位置は呼び出し側で戻す（MediaPlayer.keepStateDuring）。
   */
  mount(container: HTMLElement): void {
    this.hostWindow.cancelAnimationFrame(this.frame);
    container.append(this.root);
    const prevWin = this.hostWindow;
    this.hostWindow = container.ownerDocument.defaultView ?? window;
    // カウントダウン中に別のウィンドウへ移したら、タイマーも新しいウィンドウへ移し直す
    if (this.countdownState && this.countdownTimer && this.countdownTimer.win !== this.hostWindow) {
      prevWin.clearTimeout(this.countdownTimer.id);
      this.countdownTimer = { win: this.hostWindow, id: this.hostWindow.setTimeout(this.stepCountdown, 1000) };
    }
    this.frame = this.hostWindow.requestAnimationFrame(this.loop);
  }

  /** いま画面を表示しているウィンドウ */
  get window(): Window {
    return this.hostWindow;
  }

  /** 公開した採点結果の URL を、QR コードで画面の右下に出す。null で消す */
  setResultsQr(url: string | null): void {
    const doc = this.root.ownerDocument;
    this.qr.hidden = url === null;
    if (url === null) {
      this.qr.replaceChildren();
      return;
    }
    const caption = doc.createElement("div");
    caption.className = "nt-qr-caption";
    caption.textContent = "採点結果";
    // URL はホスト名とパスの 2 行に分ける（途中で折り返さないように）
    const u = new URL(url);
    const lines = [u.host, u.pathname].map((t) => {
      const line = doc.createElement("div");
      line.className = "nt-qr-url";
      line.textContent = t;
      return line;
    });
    this.qr.replaceChildren(qrSvg(url, doc), caption, ...lines);
  }

  get resultsQrShown(): boolean {
    return !this.qr.hidden;
  }

  /** 背景画像（動画がない曲で表示する） */
  setImage(file: File | null): void {
    if (this.imageUrl) URL.revokeObjectURL(this.imageUrl);
    this.imageUrl = file ? URL.createObjectURL(file) : null;
    if (this.imageUrl) this.image.src = this.imageUrl;
    else this.image.removeAttribute("src");
    this.image.hidden = !this.imageUrl;
  }

  /** 画面全体の大きさ（分離表示のときは幅が 2 倍になる） */
  get outerSize(): { width: number; height: number } {
    const s = this.game.settings;
    return { width: s.windowWidth * (s.separateMedia ? 2 : 1), height: s.windowHeight };
  }

  // ---- 描画 ----

  private loop = () => {
    this.frame = this.hostWindow.requestAnimationFrame(this.loop);
    this.game.tick();
    this.renderTime();
    this.renderWipe();
    // 上位 3 人を隠す時刻になったら描き直す（コメントが来なくても）
    if (this.game.playing && this.game.liveTopVisible !== this.liveTopShown) this.renderLive();
    // 別ウィンドウへ移しても時刻の基準がずれないよう、全ウィンドウ共通の Date.now() を使う
    this.confetti.step(Date.now());
  };

  // ---- 演出（Web 版で追加） ----

  /** 紙吹雪を降らせる */
  celebrate(): void {
    const s = this.game.settings;
    this.confetti.burst(s.windowWidth, s.windowHeight, s.confettiAmount, Date.now());
  }

  get confettiActive(): boolean {
    return this.confetti.active;
  }

  /**
   * 開始前のカウントダウン。seconds 秒数えてから done を呼ぶ。
   * 途中でやめるときは cancelCountdown。
   */
  startCountdown(seconds: number, done: () => void): void {
    this.cancelCountdown();
    this.countdownState = { left: seconds, done };
    this.stepCountdown();
  }

  private stepCountdown = (): void => {
    const state = this.countdownState;
    if (!state) return;
    if (state.left <= 0) {
      this.cancelCountdown();
      state.done();
      return;
    }
    this.countdown.hidden = false;
    // 数字を入れ替えるたびに、出てくる動きをやり直す
    const n = this.root.ownerDocument.createElement("span");
    n.className = "nt-countdown-number nt-shadow";
    n.textContent = String(state.left);
    this.countdown.replaceChildren(n);
    state.left--;
    // 表示しているウィンドウのタイマーを使う（このページが隠れていても、間引かれにくい）
    this.countdownTimer = { win: this.hostWindow, id: this.hostWindow.setTimeout(this.stepCountdown, 1000) };
  };

  cancelCountdown(): void {
    if (this.countdownTimer) this.countdownTimer.win.clearTimeout(this.countdownTimer.id);
    this.countdownTimer = null;
    this.countdownState = null;
    this.countdown.hidden = true;
    this.countdown.replaceChildren();
  }

  get countingDown(): boolean {
    return this.countdownState !== null;
  }

  private renderLive(): void {
    const g = this.game;
    const s = g.settings;
    const show = g.playing && (s.showLiveTop || s.showParticipantCount);
    this.live.hidden = !show;
    if (!show) return;
    const doc = this.root.ownerDocument;
    const rows: HTMLElement[] = [];
    if (s.showParticipantCount) {
      const c = doc.createElement("div");
      c.className = "nt-live-count nt-shadow";
      c.textContent = `参加 ${g.participantCount} 人`;
      rows.push(c);
    }
    this.liveTopShown = g.liveTopVisible;
    if (s.showLiveTop && this.liveTopShown) {
      for (const e of g.liveTop(3)) {
        const r = doc.createElement("div");
        r.className = "nt-live-row nt-shadow";
        const cup = doc.createElement("span");
        cup.className = "nt-cup";
        const svg = cupSvg(e.rank, doc);
        if (svg) cup.append(svg);
        const name = doc.createElement("span");
        name.className = "nt-live-name";
        name.textContent = e.user.name;
        const score = doc.createElement("span");
        score.className = "nt-live-score";
        score.textContent = `${e.score}点`;
        r.append(cup, name, score);
        rows.push(r);
      }
    }
    this.live.replaceChildren(...rows);
  }

  private renderSettings(): void {
    this.renderSongCard();
    const s = this.game.settings;
    const w = s.windowWidth;
    const h = s.windowHeight;
    const scale = w / LIMITS.referenceWidth;
    const outer = this.outerSize;
    Object.assign(this.root.style, { width: `${outer.width}px`, height: `${outer.height}px` });
    this.root.classList.toggle("nt-separate", s.separateMedia);
    this.root.classList.toggle("nt-no-toolbars", s.showControlPanel);
    Object.assign(this.media.style, { width: `${w}px`, height: `${h}px` });
    Object.assign(this.chroma.style, { width: `${w}px`, height: `${h}px` });
    this.chroma.hidden = !s.separateMedia;
    Object.assign(this.grid.style, {
      width: `${LIMITS.referenceWidth}px`,
      height: `${(h / w) * LIMITS.referenceWidth}px`,
      transform: `scale(${scale})`,
      gridTemplateRows: `${this.topRatio}fr 5px ${1 - this.topRatio}fr`,
    });
    this.root.style.setProperty("--fit", s.mediaStretch === "fill" ? "fill" : "contain");
    this.root.style.setProperty("--message-size", `${s.messageFontSize}px`);
    this.root.style.setProperty("--lyric-size", `${s.lyricFontSize}px`);
    this.root.style.setProperty("--ranking-size", `${s.rankingFontSize}px`);
    this.root.style.setProperty("--message-font", fontFamily(s.messageFontFamily));
    this.root.style.setProperty("--lyric-font", fontFamily(s.lyricFontFamily));
    this.root.style.setProperty("--ranking-font", fontFamily(s.rankingFontFamily));
    this.root.style.setProperty("--time-font", fontFamily(s.timeFontFamily));
    this.root.style.setProperty("--title-font", fontFamily(s.titleFontFamily));
    // messageColor → --message-color、lyricSungColor → --lyric-sung-color
    for (const k of COLOR_KEYS) {
      const name = k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      this.root.style.setProperty(`--${name}`, normalizeColor(s[k]) ?? DEFAULT_SETTINGS[k]);
    }
    this.root.style.setProperty("--chroma-color", normalizeChroma(s.chromaColor) ?? DEFAULT_SETTINGS.chromaColor);
    // 「透過」では、画面の黒い地も透明にする（右の画像・動画の部分は黒いまま）
    this.root.classList.toggle("nt-transparent", s.separateMedia && s.chromaColor === CHROMA_TRANSPARENT);
    this.bottomRect.style.opacity = String(s.bottomGridOpacity);
    this.bottomRect.hidden = s.separateMedia;
    this.timeBox.hidden = !s.showTimeOnLyricsGrid;
    this.lineCount.value = String(s.recentLyricLineCount);
    for (const t of this.toggles) {
      t.el.classList.toggle("nt-on", s[t.key]);
      t.el.setAttribute("aria-pressed", String(s[t.key]));
    }
    for (const b of this.fontButtons) b.el.disabled = !this.game.canChangeFontSize(b.key, b.d);
    // 文字の大きさが変わるとワイプの割り振り（文字幅の比）も変わるので作り直す
    for (const v of this.lyricViews.values()) v.rebuild();
    this.renderLive();
  }

  private renderState(): void {
    const g = this.game;
    this.disconnected.hidden = g.connected;
    this.root.classList.toggle("nt-offline", !g.connected);
    this.renderLive();
    if (g.playing) this.everPlayed = true;
    this.root.classList.toggle("nt-playing", g.playing);
    this.renderSongCard();
  }

  private renderMessages(): void {
    const list = this.messagesList;
    const msgs = this.game.messages;
    // クリアや古いログの削除で先頭が変わったら描き直す。そうでなければ増えた分だけ足す
    const first = list.firstElementChild?.textContent;
    if (list.childElementCount > msgs.length || (first !== undefined && first !== msgs[0])) {
      list.replaceChildren();
    }
    for (let i = list.childElementCount; i < msgs.length; i++) {
      const div = document.createElement("div");
      div.className = "nt-message nt-shadow";
      div.textContent = msgs[i];
      list.append(div);
    }
    list.scrollTop = list.scrollHeight;
  }

  private renderLyrics(): void {
    const g = this.game;
    const keep = new Set(g.recentLyrics.map((l) => l.key));
    for (const [key, v] of this.lyricViews) {
      if (!keep.has(key)) {
        v.el.remove();
        this.lyricViews.delete(key);
      }
    }
    for (const l of g.recentLyrics) {
      if (!this.lyricViews.has(l.key)) {
        const v = new LyricView(l, () => `bold ${g.settings.lyricFontSize}px ${fontFamily(g.settings.lyricFontFamily)}`);
        this.lyricViews.set(l.key, v);
        this.lyricsList.append(v.el);
      }
    }
    this.titleText.textContent = g.lyricTitle;
    this.title.classList.toggle("nt-shown", g.lastLyricShown);
    if (g.lyrics !== this.lastLoadedLyrics) {
      this.lastLoadedLyrics = g.lyrics;
      this.hideIntroForRanking = false;
    }
    this.renderSongCard();
    this.root.classList.toggle("nt-title-shown", g.lastLyricShown);
  }

  /** 曲を読み込んで、まだ流していないあいだだけ、曲の紹介を出す */
  private renderSongCard(): void {
    const g = this.game;
    const card = this.songCard;
    const show = g.loaded && !g.playedSinceLoad && !g.playing && g.settings.showSongInfo && !this.hideIntroForRanking;
    card.hidden = !show;
    // 前の曲のランキングを出していても、次の曲を読み込んだら紹介に切り替える
    this.root.classList.toggle("nt-ranking-mode", (this.everPlayed || this.hideIntroForRanking) && !g.playing && !show);
    this.root.classList.toggle("nt-song-intro", show);
    if (!show) return;
    const doc = card.ownerDocument;
    const line = (cls: string, ...parts: (string | Node)[]) => {
      const d = doc.createElement("div");
      d.className = cls;
      d.append(...parts);
      return d;
    };
    const rows: HTMLElement[] = [line("nt-song-title", `♪ ${g.lyricTitle || "（曲名なし）"}`)];
    const d = g.difficulty;
    if (d) {
      const st = doc.createElement("span");
      st.className = `nt-stars nt-level-${d.level}`;
      const { frame, over } = starParts(d.level);
      st.textContent = frame;
      if (over) {
        // 枠を超えたぶんは、色を変えて出す
        const o = doc.createElement("span");
        o.className = "nt-stars-over";
        o.textContent = over;
        st.append(o);
      }
      rows.push(line("nt-song-row", "難易度 ", st, ` ${d.label}`));
    }
    if (g.songBest) {
      rows.push(line("nt-song-row", `この曲の最高点 ${g.songBest.score}点 ${g.songBest.name}`));
    } else if (g.songKey && g.settings.recordScores) {
      rows.push(line("nt-song-row nt-song-new", "この曲ははじめて"));
    }
    card.replaceChildren(...rows);
  }

  private renderRanking(): void {
    const g = this.game;
    if (g.rankedUsers.length === 0 && !g.rankingInProgress) {
      this.hideIntroForRanking = false;
      this.renderSongCard();
    }
    // 1 人ずつの行、何人かをまとめた行、下位の人数だけの行（参加者が多いとき。src/core/game.ts の rankingSteps）
    const items: HTMLElement[] = g.rankedSteps.map((step) =>
      step.kind === "single" ? this.rankingItem(step.users[0]) : step.kind === "group" ? this.rankingGroupItem(step.users) : this.rankingRestItem(step.users),
    );
    // 通しのランキングは、見出しを付けて曲のランキングと見分ける（Web 版で追加）
    if (g.rankingKind === "total" && (items.length > 0 || g.rankingInProgress)) {
      const head = document.createElement("div");
      head.className = "nt-rank-head nt-shadow";
      head.textContent = `通しのランキング（${g.songsInTotal} 曲）`;
      items.unshift(head);
    }
    this.rankingList.replaceChildren(...items);
    this.rankingList.scrollTop = 0;
  }

  /** 何人かを 1 行にまとめる（順位・点数・名前。長い名前は … で切り、1 行に収める） */
  private rankingGroupItem(users: User[]): HTMLElement {
    const g = this.game;
    const div = document.createElement("div");
    div.className = "nt-rank nt-rank-group nt-shadow";
    for (const u of users) {
      const entry = document.createElement("span");
      entry.className = "nt-rank-entry";
      // 順位・点数は幅をそろえ、プロポーショナルフォントでも名前の始まりが上下でそろうようにする
      const rank = document.createElement("span");
      rank.className = "nt-rank-no";
      rank.textContent = `${g.displayRank(u) ?? ""}位`;
      const score = document.createElement("span");
      score.className = "nt-rank-score";
      score.textContent = `${g.displayScore(u)}点`;
      const name = document.createElement("span");
      name.className = "nt-rank-name";
      name.textContent = u.name;
      if (u.premium === ChatSource.Broadcaster || u.highlighted) name.classList.add("nt-red");
      // 上がり下がりと記録更新のしるしは名前のあとに付け、名前が長いときは名前のほうを … で切る
      entry.append(rank, score, name, ...this.rankingExtras(u));
      div.append(entry);
    }
    return div;
  }

  /** 下位は名前を出さず、順位の範囲と人数だけにする（同点がまたがると、上の行と同じ順位から始まることがある） */
  private rankingRestItem(users: User[]): HTMLElement {
    const div = document.createElement("div");
    div.className = "nt-rank nt-rank-rest nt-shadow";
    const first = this.game.displayRank(users[0]) ?? "";
    const last = this.game.displayRank(users[users.length - 1]) ?? "";
    div.textContent = `${first === last ? `${first}位` : `${first}〜${last}位`} ${users.length}人`;
    return div;
  }

  private rankingItem(u: User): HTMLElement {
    const g = this.game;
    const rankNo = g.displayRank(u);
    const div = document.createElement("div");
    div.className = "nt-rank nt-shadow";
    // 1〜3 位はカップ（Web 版で追加）。ほかの順位も幅をそろえる
    const cup = document.createElement("span");
    cup.className = "nt-cup";
    const svg = cupSvg(rankNo);
    if (svg) cup.append(svg);
    const rank = document.createElement("span");
    rank.textContent = `${rankNo ?? ""}位`;
    const score = document.createElement("span");
    score.textContent = `${g.displayScore(u)}点`;
    const name = document.createElement("span");
    name.className = "nt-rank-name";
    name.textContent = u.name;
    if (u.premium === ChatSource.Broadcaster || u.highlighted) name.classList.add("nt-red");
    div.append(cup, rank, score, name, ...this.rankingExtras(u));
    return div;
  }

  /** 前回順位からの上がり下がりと、記録更新のしるし（曲のランキングだけ）。名前のあとに付ける */
  private rankingExtras(u: User): HTMLElement[] {
    const g = this.game;
    if (g.rankingKind !== "song") return [];
    const out: HTMLElement[] = [];
    const change = rankChangeElement(u.rank, u.previousRank);
    if (change) out.push(change);
    // 記録の更新（Web 版で追加）。この曲の最高点を優先して 1 つだけ出す
    const r = g.settings.showRecordBadges ? u.record : null;
    if (r && (r.newSongBest || r.newBest)) {
      const badge = document.createElement("span");
      badge.className = `nt-badge ${r.newSongBest ? "nt-badge-song" : "nt-badge-self"}`;
      badge.textContent = r.newSongBest ? "最高点" : "自己ベスト";
      badge.title = r.newSongBest ? "この曲の最高点を更新" : `自己ベストを更新（前は ${r.bestBefore}点）`;
      out.push(badge);
    }
    return out;
  }

  private renderTime(): void {
    const p = this.game.player;
    const text = `${formatTime(p?.position ?? 0)} / ${formatTime(p?.duration ?? 0)}`;
    if (text !== this.lastTime) {
      this.timeBox.textContent = text;
      this.lastTime = text;
    }
  }

  private renderWipe(): void {
    if (this.lyricViews.size === 0) return;
    const t = (this.game.player?.position ?? 0) - (this.game.lyrics?.offset ?? 0);
    for (const v of this.lyricViews.values()) v.update(t);
  }

  // ---- 部品 ----

  private button(name: IconName, title: string, onClick: () => void, cls = ""): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.append(icon(name));
    b.title = title;
    b.setAttribute("aria-label", title);
    if (cls) b.className = cls;
    b.addEventListener("click", onClick);
    return b;
  }

  private toggle(name: IconName, title: string, key: "showNameEntryMessages" | "showPointMessages" | "showFilteredMessages") {
    const b = this.button(name, title, () => this.game.updateSettings({ [key]: !this.game.settings[key] }));
    this.toggles.push({ key, el: b });
    return b;
  }

  private fontButton(key: FontKey, d: number, cls = ""): HTMLButtonElement {
    const b = this.button(d > 0 ? "fontUp" : "fontDown", d > 0 ? "文字を大きく" : "文字を小さく", () => this.game.changeFontSize(key, d), cls);
    this.fontButtons.push({ key, d, el: b });
    return b;
  }

  private setupSplitter(splitter: HTMLDivElement): void {
    splitter.addEventListener("pointerdown", (e) => {
      splitter.setPointerCapture(e.pointerId);
      const rect = this.grid.getBoundingClientRect();
      const move = (ev: PointerEvent) => {
        const r = (ev.clientY - rect.top) / rect.height;
        this.topRatio = Math.min(0.95, Math.max(0.05, r));
        this.grid.style.gridTemplateRows = `${this.topRatio}fr 5px ${1 - this.topRatio}fr`;
      };
      const up = (ev: PointerEvent) => {
        splitter.removeEventListener("pointermove", move);
        splitter.removeEventListener("pointerup", up);
        splitter.removeEventListener("pointercancel", up);
        if (splitter.hasPointerCapture?.(ev.pointerId)) splitter.releasePointerCapture(ev.pointerId);
      };
      splitter.addEventListener("pointermove", move);
      splitter.addEventListener("pointerup", up);
      splitter.addEventListener("pointercancel", up);
    });
  }
}

/** 歌詞 1 行。ワイプ表示なら文字ごとの span を持ち、再生位置に合わせて色を塗る */
class LyricView {
  readonly el: HTMLDivElement;
  private chars: WipeChar[] = [];
  private spans: HTMLSpanElement[] = [];
  /** 塗り終えた文字の数 */
  private done = 0;
  private partial = -1;

  constructor(
    private readonly lyric: RecentLyric,
    /** 文字幅を測るフォント（canvas の font の書式） */
    private readonly font: () => string,
  ) {
    this.el = document.createElement("div");
    this.el.className = "nt-lyric nt-shadow";
    this.rebuild();
  }

  rebuild(): void {
    const { line, wipe } = this.lyric;
    this.done = 0;
    this.partial = -1;
    if (!wipe) {
      this.el.textContent = line.text === "" ? "​" : line.text;
      this.spans = [];
      this.chars = [];
      return;
    }
    const font = this.font();
    this.chars = wipeChars(line.textWithTimeTag, (c) => measure(c, font));
    this.spans = this.chars.map((c) => {
      const s = document.createElement("span");
      s.textContent = c.char;
      return s;
    });
    this.el.replaceChildren(...this.spans);
  }

  /** t は歌詞の時刻（秒。オフセットを引いた再生位置） */
  update(t: number): void {
    if (this.spans.length === 0) return;
    // 巻き戻し（ランキングから再開など）に備え、進んだ分だけでなく戻った分も直す
    let done = 0;
    while (done < this.chars.length && t >= this.chars[done].end) done++;
    if (done !== this.done) {
      const [lo, hi] = done > this.done ? [this.done, done] : [done, this.done];
      for (let i = lo; i < hi; i++) this.spans[i].classList.toggle("nt-wiped", i < done);
      this.done = done;
    }
    const partial = done < this.chars.length && t > this.chars[done].start ? done : -1;
    if (this.partial !== -1 && this.partial !== partial) this.spans[this.partial].style.removeProperty("--p");
    if (partial !== -1) {
      const c = this.chars[partial];
      const p = Math.min(1, Math.max(0, (t - c.start) / (c.end - c.start)));
      const s = this.spans[partial];
      s.classList.add("nt-wiping");
      s.style.setProperty("--p", `${(p * 100).toFixed(1)}%`);
    }
    if (this.partial !== -1 && this.partial !== partial) this.spans[this.partial].classList.remove("nt-wiping");
    this.partial = partial;
  }
}

let canvas: HTMLCanvasElement | null = null;
const widthCache = new Map<string, number>();
function measure(c: string, font: string): number {
  const key = `${font}\u0000${c}`;
  const cached = widthCache.get(key);
  if (cached !== undefined) return cached;
  canvas ??= document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return 16;
  ctx.font = font;
  const w = ctx.measureText(c).width;
  widthCache.set(key, w);
  return w;
}

const WARNING_SVG = `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 2 1 21h22L12 2z" fill="#f5c400" stroke="#7a5b00" stroke-width="1"/><rect x="11" y="8" width="2" height="7" fill="#000"/><rect x="11" y="17" width="2" height="2" fill="#000"/></svg>`;
