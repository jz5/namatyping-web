/**
 * ボタンの説明のバルーン（Web 版で追加）
 *
 * ブラウザの title のツールチップは出るまで遅く、文字も小さくてわかりにくいので、代わりに吹き出しで説明する。
 * title は、マウスを乗せたとき（またはキーボードで選んだとき）に data-tip へ移し、ブラウザのツールチップを出さない。
 * 読み上げには aria-description で残す。
 * 「置換ファイル生成：歌詞ファイルから…」のように全角コロンがあれば、前を見出し・後ろを説明として出す。
 *
 * 配信用の画面（#screen-home の中）は、配信用ウィンドウへ移ると吹き出しを出せないので、title のままにする。
 * 配信用の画面がこのページにあるときは、吹き出しを画面に重ねない（配信に映ってしまうため）。
 * 横の欄（操作パネル・セットリスト）のボタンでは、画面の横の空いているところに、幅を詰めて出す。
 */

const SHOW_DELAY_MS = 250;
const MARGIN = 8;
const SKIP = "#screen-home, .nt-screen";

export interface BalloonText {
  heading: string;
  body: string;
}

/** 説明を見出しと本文に分ける */
export function splitTip(tip: string): BalloonText {
  const i = tip.indexOf("：");
  return i > 0 ? { heading: tip.slice(0, i), body: tip.slice(i + 1) } : { heading: "", body: tip };
}

type Rect = { left: number; top: number; right: number; bottom: number };

/** 横の範囲（left〜right の間に吹き出しを収める） */
export interface Band {
  left: number;
  right: number;
}

/**
 * 重ねたくない領域（配信用の画面）の横にあるボタンなら、そちら側の空いている横の範囲。
 * ボタンが領域の上や下にあるとき（ヘッダーなど）は null（横の範囲は狭めない）
 */
export function bandBeside(target: Rect, avoid: Rect | null, viewport: { width: number }): Band | null {
  if (!avoid) return null;
  if (target.left >= avoid.right) return { left: avoid.right + MARGIN, right: viewport.width - MARGIN };
  if (target.right <= avoid.left) return { left: MARGIN, right: avoid.left - MARGIN };
  return null;
}

/** 吹き出しの位置。下に入らなければ上に出す。左右は画面（band があればその範囲）の中に収める */
export function placeBalloon(
  target: Rect,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  band: Band | null = null,
): { left: number; top: number; above: boolean; arrowX: number } {
  const lo = band?.left ?? MARGIN;
  const hi = band?.right ?? viewport.width - MARGIN;
  const center = (target.left + target.right) / 2;
  const left = Math.min(Math.max(center - size.width / 2, lo), Math.max(lo, hi - size.width));
  const below = target.bottom + MARGIN;
  const above = below + size.height > viewport.height - MARGIN && target.top - MARGIN - size.height >= MARGIN;
  return { left, top: above ? target.top - MARGIN - size.height : below, above, arrowX: center - left };
}

/** 説明を変える（状態で説明が変わるボタン用） */
export function setTip(el: HTMLElement, tip: string): void {
  el.removeAttribute("title");
  el.dataset.tip = tip;
  if (el.getAttribute("aria-label") !== tip) el.setAttribute("aria-description", tip);
}

export function installBalloons(doc: Document = document): void {
  const balloon = doc.createElement("div");
  balloon.className = "balloon";
  balloon.setAttribute("role", "tooltip");
  balloon.hidden = true;
  const heading = doc.createElement("b");
  const body = doc.createElement("span");
  balloon.append(heading, body);

  let target: HTMLElement | null = null;
  let timer: number | undefined;

  /** 説明のある要素を探し、title を data-tip へ移す */
  function find(node: EventTarget | null): HTMLElement | null {
    if (!(node instanceof Element)) return null;
    const el = node.closest<HTMLElement>("[title], [data-tip]");
    if (!el || el.closest(SKIP)) return null;
    if (el.title) {
      el.dataset.tip = el.title;
      if (el.getAttribute("aria-label") !== el.title) el.setAttribute("aria-description", el.title);
      el.removeAttribute("title");
    }
    return el.dataset.tip ? el : null;
  }

  function show(el: HTMLElement): void {
    // 待つあいだに要素が消えたり、ダイアログが閉じたりしていたら出さない
    if (!el.isConnected || el.closest("[hidden], dialog:not([open])")) {
      hide();
      return;
    }
    const text = splitTip(el.dataset.tip ?? "");
    heading.textContent = text.heading;
    heading.hidden = text.heading === "";
    body.textContent = text.body;
    // モーダルのダイアログの中は、ダイアログの中に置かないと隠れてしまう
    // ポップオーバー（メニュー）の中も同じ
    const host = el.closest("dialog[open], [popover]:popover-open") ?? doc.body;
    if (balloon.parentElement !== host) host.append(balloon);
    const view = doc.defaultView!;
    const rect = el.getBoundingClientRect();
    const viewport = { width: view.innerWidth, height: view.innerHeight };
    // 配信用の画面がこのページにあれば、その横の空いているところに収まる幅にする
    // メニューの項目では、メニューの左横に出す（下に出すと、次の項目を隠してしまう）
    const menu = el.closest<HTMLElement>('[role="menu"]');
    if (menu) {
      const m = menu.getBoundingClientRect();
      balloon.style.maxWidth = `${Math.min(300, Math.max(120, m.left - 2 * MARGIN))}px`;
      balloon.hidden = false;
      balloon.style.left = `${Math.max(MARGIN, m.left - MARGIN - balloon.offsetWidth)}px`;
      balloon.style.top = `${Math.min(rect.top, viewport.height - MARGIN - balloon.offsetHeight)}px`;
      balloon.classList.remove("above");
      balloon.classList.add("beside");
      return;
    }
    balloon.classList.remove("beside");
    const band = bandBeside(rect, screenRect(), viewport);
    balloon.style.maxWidth = band ? `${Math.min(300, Math.max(120, band.right - band.left))}px` : "";
    balloon.hidden = false;
    const pos = placeBalloon(rect, { width: balloon.offsetWidth, height: balloon.offsetHeight }, viewport, band);
    balloon.style.left = `${pos.left}px`;
    balloon.style.top = `${pos.top}px`;
    balloon.style.setProperty("--arrow-x", `${pos.arrowX}px`);
    balloon.classList.toggle("above", pos.above);
  }

  /** このページにある配信用の画面の位置（別ウィンドウに出しているときや、隠れているときは null） */
  function screenRect(): Rect | null {
    const screen = doc.querySelector<HTMLElement>("#screen-home .nt-screen");
    if (!screen) return null;
    const r = screen.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? r : null;
  }

  function hide(): void {
    clearTimeout(timer);
    target = null;
    balloon.hidden = true;
  }

  doc.addEventListener("pointerover", (e) => {
    if (e.pointerType === "touch") return;
    const el = find(e.target);
    if (el === target) return;
    hide();
    if (!el) return;
    target = el;
    timer = window.setTimeout(() => show(el), SHOW_DELAY_MS);
  });
  doc.addEventListener("pointerout", (e) => {
    if (target && !(e.relatedTarget instanceof Node && target.contains(e.relatedTarget))) hide();
  });
  doc.addEventListener("focusin", (e) => {
    const el = find(e.target);
    if (!el || !el.matches(":focus-visible")) return;
    hide();
    target = el;
    show(el);
  });
  doc.addEventListener("focusout", hide);
  doc.addEventListener("pointerdown", hide);
  doc.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hide();
  });
  doc.addEventListener("scroll", hide, true);
}
