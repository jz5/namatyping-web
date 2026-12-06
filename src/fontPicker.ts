/**
 * フォントの選択（Web 版で追加）
 *
 * - FontCatalog … 選べるフォントの一覧。よく使う日本語のフォント（KNOWN_FONTS）のうち、このパソコンに入っているものから始める。
 *   Chrome・Edge では、パソコンに入っているフォントをすべて読める（Local Font Access API。初回は許可を求められる）。
 *   そのとき、フォントファイルから日本語の名前を読む（fontNames.ts）。読んだ名前はブラウザに覚えておく。
 * - FontPicker … 今のフォントをそのフォントで見せるボタン。押すと、検索欄と一覧が開く。
 *   一覧は「日本語のフォント」「そのほかのフォント」に分け、名前とお手本の文字をそのフォントで出す。
 *   入っているかわからないフォントも、検索欄に名前を入れて「〜を指定する」で選べる。
 *
 * 設定に保存するのは CSS で指定する英語のファミリー名。表示には日本語の名前を使う。
 */
import { blobReader, readFontNames } from "./fontNames";
import { icon } from "./icons";

export interface FontEntry {
  /** CSS の font-family に入れる名前 */
  family: string;
  /** 表示する名前（日本語の名前があればそれ） */
  name: string;
  japanese: boolean;
}

/** よく使う日本語のフォント（Windows・Mac・Google Fonts） */
export const KNOWN_FONTS: readonly FontEntry[] = [
  ["Yu Gothic UI", "Yu Gothic UI"],
  ["Yu Gothic", "游ゴシック"],
  ["YuGothic", "游ゴシック体"],
  ["Yu Mincho", "游明朝"],
  ["YuMincho", "游明朝体"],
  ["Meiryo UI", "Meiryo UI"],
  ["Meiryo", "メイリオ"],
  ["BIZ UDPGothic", "BIZ UDPゴシック"],
  ["BIZ UDGothic", "BIZ UDゴシック"],
  ["BIZ UDPMincho", "BIZ UDP明朝"],
  ["MS PGothic", "ＭＳ Ｐゴシック"],
  ["MS Gothic", "ＭＳ ゴシック"],
  ["MS PMincho", "ＭＳ Ｐ明朝"],
  ["MS UI Gothic", "MS UI Gothic"],
  ["UD Digi Kyokasho NP-R", "UD デジタル 教科書体 NP-R"],
  ["UD Digi Kyokasho NP-B", "UD デジタル 教科書体 NP-B"],
  ["Hiragino Sans", "ヒラギノ角ゴシック"],
  ["Hiragino Kaku Gothic ProN", "ヒラギノ角ゴ ProN"],
  ["Hiragino Maru Gothic ProN", "ヒラギノ丸ゴ ProN"],
  ["Hiragino Mincho ProN", "ヒラギノ明朝 ProN"],
  ["Toppan Bunkyu Gothic", "凸版文久ゴシック"],
  ["Toppan Bunkyu Mincho", "凸版文久明朝"],
  ["Tsukushi A Round Gothic", "筑紫A丸ゴシック"],
  ["Klee", "クレー"],
  ["Osaka", "Osaka"],
  ["Noto Sans JP", "Noto Sans JP"],
  ["Noto Serif JP", "Noto Serif JP"],
  ["M PLUS Rounded 1c", "M PLUS Rounded 1c"],
].map(([family, name]) => ({ family, name, japanese: true }));

/** フォントがこのパソコンに入っているか */
export type InstalledCheck = (family: string) => boolean;

/** 文字の幅を、指定したフォントと既定のフォントで比べる（入っていなければ既定のフォントと同じ幅になる） */
export function canvasCheck(doc: Document = document): InstalledCheck {
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = doc.createElement("canvas").getContext("2d");
  } catch {
    // canvas のない環境
  }
  if (!ctx) return () => true;
  const c = ctx;
  const text = "あいうえお漢字のフォントABCabc0123";
  const width = (font: string) => {
    c.font = `32px ${font}`;
    return c.measureText(text).width;
  };
  const bases = ["monospace", "serif", "sans-serif"].map((b) => [b, width(b)] as const);
  return (family) => bases.some(([b, w]) => width(`"${family}", ${b}`) !== w);
}

interface LocalFontData {
  family: string;
  style: string;
  postscriptName: string;
  blob(): Promise<Blob>;
}
type QueryLocalFonts = () => Promise<LocalFontData[]>;

const CACHE_KEY = "namatyping-font-names";
const READ_CONCURRENCY = 3;

function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export class FontCatalog {
  private readonly entries = new Map<string, FontEntry>();
  private readonly listeners = new Set<() => void>();
  /** パソコンのフォントの読み込みの状態 */
  localState: "none" | "loading" | "loaded" | "failed" = "none";
  /** 読み込み中の、名前を読み終えた数と全体の数 */
  progress = { done: 0, total: 0 };
  private storage: Storage | null;

  constructor(
    check: InstalledCheck = canvasCheck(),
    private readonly query: QueryLocalFonts | undefined = (window as Window & { queryLocalFonts?: QueryLocalFonts })
      .queryLocalFonts?.bind(window),
    storage?: Storage | null,
  ) {
    this.storage = storage === undefined ? defaultStorage() : storage;
    for (const f of KNOWN_FONTS) if (check(f.family)) this.entries.set(f.family, f);
  }

  /** フォント名のキャッシュをもう書かない（このブラウザのデータを消すとき。読み込みの途中で書き戻さないように） */
  stopCaching(): void {
    this.storage = null;
  }

  get localSupported(): boolean {
    return this.query !== undefined;
  }

  /** 日本語のフォントを先に、名前の順に並べる */
  get list(): FontEntry[] {
    return [...this.entries.values()].sort((a, b) => Number(b.japanese) - Number(a.japanese) || a.name.localeCompare(b.name, "ja"));
  }

  /** 表示する名前。一覧になければ設定の名前のまま */
  nameOf(family: string): string {
    return this.entries.get(family)?.name ?? KNOWN_FONTS.find((f) => f.family === family)?.name ?? family;
  }

  on(fn: () => void): void {
    this.listeners.add(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  /** パソコンに入っているフォントをすべて一覧に入れ、日本語の名前を読む */
  async loadLocal(): Promise<void> {
    if (!this.query || this.localState === "loading" || this.localState === "loaded") return;
    this.localState = "loading";
    this.emit();
    let fonts: LocalFontData[];
    try {
      fonts = await this.query();
    } catch {
      this.localState = "failed";
      this.emit();
      return;
    }
    // ファミリーごとに 1 つ（標準の太さに近いもの）だけ名前を読む
    const byFamily = new Map<string, LocalFontData>();
    for (const f of fonts) {
      const cur = byFamily.get(f.family);
      if (!cur || (rank(f.style) < rank(cur.style))) byFamily.set(f.family, f);
    }
    const cache = this.readCache();
    const queue: LocalFontData[] = [];
    for (const [family, f] of byFamily) {
      if (this.entries.has(family)) continue;
      const known = KNOWN_FONTS.find((k) => k.family === family);
      const cached = cache[f.postscriptName];
      if (known) this.entries.set(family, known);
      else if (cached) this.entries.set(family, { family, name: cached[0] || family, japanese: cached[1] === 1 });
      else {
        this.entries.set(family, { family, name: family, japanese: false });
        queue.push(f);
      }
    }
    this.progress = { done: 0, total: queue.length };
    this.emit();

    let last = Date.now();
    const worker = async () => {
      for (let f = queue.shift(); f; f = queue.shift()) {
        try {
          const names = await readFontNames(blobReader(await f.blob()));
          const hit = names.find((n) => n.postscriptName === f.postscriptName) ?? names[0];
          if (hit) {
            this.entries.set(f.family, { family: f.family, name: hit.familyJa || f.family, japanese: hit.japanese });
            cache[f.postscriptName] = [hit.familyJa, hit.japanese ? 1 : 0];
          }
        } catch {
          // 読めないフォントは英語の名前のまま
        }
        this.progress.done++;
        if (Date.now() - last > 300) {
          last = Date.now();
          this.emit();
        }
      }
    };
    await Promise.all(Array.from({ length: READ_CONCURRENCY }, worker));
    this.writeCache(cache);
    this.localState = "loaded";
    this.emit();
  }

  private readCache(): Record<string, [string, number]> {
    try {
      return JSON.parse(this.storage?.getItem(CACHE_KEY) ?? "{}") as Record<string, [string, number]>;
    } catch {
      return {};
    }
  }

  private writeCache(cache: Record<string, [string, number]>): void {
    try {
      this.storage?.setItem(CACHE_KEY, JSON.stringify(cache));
    } catch {
      // 保存できなくても、次に読み直すだけ
    }
  }
}

/** 標準の太さに近い順 */
function rank(style: string): number {
  const s = style.toLowerCase();
  if (/^(regular|normal|book|roman|w3|w4)$/.test(s)) return 0;
  if (/regular|w3|w4|medium/.test(s)) return 1;
  return 2;
}

/** 検索の比べ方（大文字・小文字、全角・半角、カタカナ・ひらがなを区別しない） */
export function normalizeForSearch(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/g, "");
}

const SAMPLE = "あいうえお 漢字 Aa";
let pickerCount = 0;
/** 開いている一覧（一度に 1 つだけ開く） */
let openPicker: FontPicker | null = null;

export class FontPicker {
  readonly root: HTMLElement;
  private readonly trigger: HTMLButtonElement;
  private readonly triggerName: HTMLSpanElement;
  private readonly panel: HTMLElement;
  private readonly search: HTMLInputElement;
  private readonly listbox: HTMLElement;
  private readonly loadButton: HTMLButtonElement;
  private readonly status: HTMLElement;
  private readonly id = `font-picker-${++pickerCount}`;
  private options: { el: HTMLElement; family: string }[] = [];
  private active = -1;
  private hostDialog: HTMLDialogElement | null = null;

  constructor(
    private readonly catalog: FontCatalog,
    /** 何のフォントか（「歌詞」など）。読み上げに使う */
    private readonly label: string,
    private readonly getValue: () => string,
    private readonly onChange: (family: string) => void,
  ) {
    const doc = document;
    this.root = doc.createElement("div");
    this.root.className = "font-picker";

    this.trigger = doc.createElement("button");
    this.trigger.type = "button";
    this.trigger.className = "fp-trigger";
    this.trigger.setAttribute("aria-expanded", "false");
    this.trigger.setAttribute("aria-controls", `${this.id}-panel`);
    this.triggerName = doc.createElement("span");
    this.triggerName.className = "fp-trigger-name";
    const chevron = icon("chevronDown");
    this.trigger.append(this.triggerName, chevron);
    this.trigger.addEventListener("click", () => (this.isOpen ? this.close() : this.open()));

    this.panel = doc.createElement("div");
    this.panel.className = "fp-panel";
    this.panel.id = `${this.id}-panel`;
    this.panel.hidden = true;

    this.search = doc.createElement("input");
    this.search.type = "search";
    this.search.className = "fp-search";
    this.search.placeholder = "名前で探す（日本語・英語）";
    this.search.autocomplete = "off";
    this.search.setAttribute("role", "combobox");
    this.search.setAttribute("aria-label", `${label}のフォントを探す`);
    this.search.setAttribute("aria-controls", `${this.id}-list`);
    this.search.setAttribute("aria-expanded", "true");
    this.search.setAttribute("aria-autocomplete", "list");
    this.search.addEventListener("input", () => this.renderList());
    this.search.addEventListener("keydown", (e) => this.onKey(e));

    this.listbox = doc.createElement("div");
    this.listbox.className = "fp-list";
    this.listbox.id = `${this.id}-list`;
    this.listbox.setAttribute("role", "listbox");
    this.listbox.setAttribute("aria-label", `${label}のフォント`);

    const foot = doc.createElement("div");
    foot.className = "fp-foot";
    this.loadButton = doc.createElement("button");
    this.loadButton.type = "button";
    this.loadButton.textContent = "パソコンのフォントをすべて表示";
    this.loadButton.addEventListener("click", () => void catalog.loadLocal());
    this.status = doc.createElement("small");
    this.status.className = "fp-status";
    foot.append(this.loadButton, this.status);

    this.panel.append(this.search, this.listbox, foot);
    this.root.append(this.trigger, this.panel);

    catalog.on(() => {
      this.renderTrigger();
      if (this.isOpen) this.renderList();
    });
    this.renderTrigger();
  }

  get isOpen(): boolean {
    return !this.panel.hidden;
  }

  /** 設定が変わったときに呼ぶ */
  render(): void {
    this.renderTrigger();
    if (this.isOpen) this.renderList();
  }

  open(): void {
    if (openPicker && openPicker !== this) openPicker.close(false);
    openPicker = this;
    this.panel.hidden = false;
    this.trigger.setAttribute("aria-expanded", "true");
    this.search.value = "";
    this.renderList();
    this.search.focus();
    this.options[this.active]?.el.scrollIntoView?.({ block: "nearest" });
    document.addEventListener("pointerdown", this.onOutside, true);
    this.hostDialog = this.root.closest("dialog");
    this.hostDialog?.addEventListener("close", this.onDialogClose);
  }

  close(focusTrigger = true): void {
    if (!this.isOpen) return;
    this.panel.hidden = true;
    this.trigger.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", this.onOutside, true);
    this.hostDialog?.removeEventListener("close", this.onDialogClose);
    this.hostDialog = null;
    if (openPicker === this) openPicker = null;
    if (focusTrigger) this.trigger.focus();
  }

  private readonly onDialogClose = () => this.close(false);

  private readonly onOutside = (e: Event) => {
    if (!(e.target instanceof Node) || !this.root.contains(e.target)) this.close(false);
  };

  private renderTrigger(): void {
    const value = this.getValue();
    this.triggerName.textContent = value ? this.catalog.nameOf(value) : "既定のフォント";
    this.triggerName.style.fontFamily = value ? cssFamily(value) : "";
    this.trigger.setAttribute("aria-label", `${this.label}のフォント：${this.triggerName.textContent}`);
  }

  private renderList(): void {
    const value = this.getValue();
    const q = normalizeForSearch(this.search.value);
    const match = (f: FontEntry) => q === "" || normalizeForSearch(f.name).includes(q) || normalizeForSearch(f.family).includes(q);
    const fonts = this.catalog.list.filter(match);
    const items: HTMLElement[] = [];
    this.options = [];
    const add = (family: string, name: string, english = "", sample = true) => {
      const el = document.createElement("div");
      el.className = "fp-option";
      el.id = `${this.id}-opt-${this.options.length}`;
      el.setAttribute("role", "option");
      el.setAttribute("aria-selected", String(family === value));
      const n = document.createElement("span");
      n.className = "fp-option-name";
      n.textContent = name;
      el.append(n);
      if (english && english !== name) {
        const en = document.createElement("span");
        en.className = "fp-option-en";
        en.textContent = english;
        el.append(en);
      }
      const s = document.createElement("span");
      if (sample) {
        s.className = "fp-option-sample";
        s.textContent = SAMPLE;
        el.append(s);
      }
      if (family) n.style.fontFamily = s.style.fontFamily = cssFamily(family);
      const idx = this.options.length;
      el.addEventListener("click", () => this.choose(family));
      el.addEventListener("pointermove", () => this.setActive(idx, false));
      this.options.push({ el, family });
      items.push(el);
    };
    const group = (text: string) => {
      const g = document.createElement("div");
      g.className = "fp-group";
      g.setAttribute("role", "presentation");
      g.textContent = text;
      items.push(g);
    };

    if (q === "") add("", "既定のフォント", "", false);
    const ja = fonts.filter((f) => f.japanese);
    const other = fonts.filter((f) => !f.japanese);
    if (ja.length) {
      group("日本語のフォント");
      for (const f of ja) add(f.family, f.name, f.family);
    }
    if (other.length) {
      group("そのほかのフォント");
      for (const f of other) add(f.family, f.name, f.family);
    }
    // 一覧にない名前も指定できる（入っているか調べられないフォントのため）
    const typed = this.search.value.trim();
    if (typed && !this.catalog.list.some((f) => f.family.toLowerCase() === typed.toLowerCase())) {
      group("一覧にないフォント");
      add(typed, `「${typed}」を指定する`, "", true);
    }
    if (this.options.length === 0) {
      const empty = document.createElement("div");
      empty.className = "fp-empty";
      empty.textContent = "見つかりません";
      items.push(empty);
    }
    this.listbox.replaceChildren(...items);
    const selected = this.options.findIndex((o) => o.family === value);
    this.setActive(q === "" ? Math.max(0, selected) : 0, false);
    this.renderFoot();
  }

  private renderFoot(): void {
    const c = this.catalog;
    this.loadButton.hidden = !c.localSupported || c.localState === "loaded";
    this.loadButton.disabled = c.localState === "loading";
    this.status.textContent =
      c.localState === "loading"
        ? c.progress.total > 0
          ? `日本語の名前を読んでいます（${c.progress.done} / ${c.progress.total}）`
          : "フォントを読んでいます…"
        : c.localState === "failed"
          ? "フォントの一覧を読めませんでした（ブラウザの許可が必要です）"
          : c.localState === "loaded"
            ? `パソコンのフォント ${c.list.length} 個を表示しています`
            : c.localSupported
              ? "よく使う日本語のフォントのうち、このパソコンに入っているものを表示しています"
              : "よく使う日本語のフォントを表示しています。ほかのフォントは、名前を入れて指定できます";
  }

  private setActive(i: number, scroll = true): void {
    if (i < 0 || i >= this.options.length) return;
    this.options[this.active]?.el.classList.remove("fp-active");
    this.active = i;
    const el = this.options[i].el;
    el.classList.add("fp-active");
    this.search.setAttribute("aria-activedescendant", el.id);
    if (scroll) el.scrollIntoView?.({ block: "nearest" });
  }

  private choose(family: string): void {
    this.onChange(family);
    this.close();
    this.renderTrigger();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === "ArrowDown") this.setActive(Math.min(this.active + 1, this.options.length - 1));
    else if (e.key === "ArrowUp") this.setActive(Math.max(this.active - 1, 0));
    else if (e.key === "Enter") {
      const o = this.options[this.active];
      if (o) this.choose(o.family);
    } else if (e.key === "Escape") this.close();
    else return;
    // ダイアログを閉じたり、フォームを送ったりしないように
    e.preventDefault();
    e.stopPropagation();
  }
}

function cssFamily(family: string): string {
  return `"${family.replace(/["\\\n]/g, "")}", sans-serif`;
}
