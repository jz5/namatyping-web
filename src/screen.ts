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
import { COLOR_KEYS, DEFAULT_SETTINGS, LIMITS, normalizeColor } from "./core/settings";
import { formatTime } from "./core/text";
import { icon, type IconName } from "./icons";
import { qrSvg } from "./qr";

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
  private readonly rankingGrid: HTMLDivElement;
  private readonly rankingList: HTMLDivElement;
  private readonly lineCount: HTMLSelectElement;
  private readonly fontButtons: { key: FontKey; d: number; el: HTMLButtonElement }[] = [];
  private readonly toggles: { key: "showNameEntryMessages" | "showPointMessages" | "showFilteredMessages"; el: HTMLButtonElement }[] = [];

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

    game.on("messages", () => this.renderMessages());
    game.on("lyrics", () => this.renderLyrics());
    game.on("ranking", () => this.renderRanking());
    game.on("state", () => this.renderState());
    game.on("settings", () => this.renderSettings());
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
    this.hostWindow = container.ownerDocument.defaultView ?? window;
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
  };

  private renderSettings(): void {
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
  }

  private renderState(): void {
    const g = this.game;
    this.disconnected.hidden = g.connected;
    if (g.playing) this.everPlayed = true;
    this.root.classList.toggle("nt-playing", g.playing);
    this.root.classList.toggle("nt-ranking-mode", this.everPlayed && !g.playing);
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
    this.root.classList.toggle("nt-title-shown", g.lastLyricShown);
  }

  private renderRanking(): void {
    const items = this.game.rankedUsers.map((u) => this.rankingItem(u));
    this.rankingList.replaceChildren(...items);
    this.rankingList.scrollTop = 0;
  }

  private rankingItem(u: User): HTMLElement {
    const div = document.createElement("div");
    div.className = "nt-rank nt-shadow";
    const rank = document.createElement("span");
    rank.textContent = `${u.rank ?? ""}位`;
    const score = document.createElement("span");
    score.textContent = `${u.score}点`;
    const name = document.createElement("span");
    name.textContent = u.name;
    if (u.premium === ChatSource.Broadcaster || u.highlighted) name.className = "nt-red";
    div.append(rank, score, name);
    return div;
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
      const up = () => {
        splitter.removeEventListener("pointermove", move);
        splitter.removeEventListener("pointerup", up);
      };
      splitter.addEventListener("pointermove", move);
      splitter.addEventListener("pointerup", up);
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
  const ctx = canvas.getContext("2d")!;
  ctx.font = font;
  const w = ctx.measureText(c).width;
  widthCache.set(key, w);
  return w;
}

const WARNING_SVG = `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 2 1 21h22L12 2z" fill="#f5c400" stroke="#7a5b00" stroke-width="1"/><rect x="11" y="8" width="2" height="7" fill="#000"/><rect x="11" y="17" width="2" height="2" fill="#000"/></svg>`;
