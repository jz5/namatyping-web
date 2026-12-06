/**
 * 配信用の別ウィンドウ
 *
 * Windows 版はウィンドウそのものをキャプチャして配信する。Web 版では画面（Screen）だけを
 * 別ウィンドウに移し、配信ソフトでそのウィンドウをキャプチャできるようにする。
 *   - popup … window.open のウィンドウ。大きさを画面に合わせる
 *   - pip   … Document Picture-in-Picture（Chrome・Edge）。常に最前面に表示される
 * どちらも同じオリジンのウィンドウなので、画面の要素をそのまま移して動かす（状態の同期は要らない）。
 */
import type { Screen } from "./screen";

export type BroadcastKind = "popup" | "pip";

interface DocumentPictureInPicture {
  requestWindow(options: { width: number; height: number }): Promise<Window>;
  window: Window | null;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPictureInPicture;
  }
}

export const pipSupported = () => "documentPictureInPicture" in window;

/** 配信用ウィンドウで開くページ（public/play/screen.html） */
const SCREEN_PAGE = "/play/screen.html";
/** 配信用ウィンドウのアドレス欄に出すパス（screen.html は拡張子なしのこのパスで開かれる） */
const SCREEN_PATH = "/play/screen";

/** 開いたウィンドウでページを読み終えるのを待つ（開いた直後はまだ about:blank） */
function loaded(win: Window, timeoutMs = 10000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      let ready = false;
      try {
        ready = win.location.href !== "about:blank" && win.document.readyState === "complete";
      } catch {
        // 読み込みの途中は触れないことがある
      }
      if (ready) resolve();
      else if (win.closed) reject(new Error("配信用ウィンドウが閉じられました"));
      else if (Date.now() - start > timeoutMs) reject(new Error("配信用ウィンドウを開けませんでした"));
      else setTimeout(check, 30);
    };
    check();
  });
}

/**
 * このサイトの空のページ（screen.html）を別ウィンドウで開き、このページのスタイルを入れて返す。
 * 採点結果の別ウィンドウにも使う。
 */
export async function openStyledPopup(name: string, width: number, height: number, title: string): Promise<Window> {
  const win = window.open(SCREEN_PAGE, name, `popup,width=${width},height=${height}`);
  if (!win) throw new Error("ウィンドウを開けませんでした。ポップアップのブロックを解除してください");
  try {
    await loaded(win);
  } catch (e) {
    win.close();
    throw e;
  }
  prepare(win, title);
  return win;
}

/** 別ウィンドウにこのページのスタイルを入れ、中身を空にする */
function prepare(win: Window, title: string): void {
  const doc = win.document;
  doc.documentElement.lang = "ja";
  // screen.html の favicon などは残し、スタイルを足す
  doc.head.replaceChildren(...doc.head.querySelectorAll('meta, link[rel~="icon"]'), ...copyStyles());
  // head を入れ替えたあとで付ける（先に付けると <title> ごと消え、ウィンドウの名前が about:blank や URL になる）
  doc.title = title;
  doc.body.replaceChildren();
}

export class BroadcastWindow {
  private win: Window | null = null;
  private kind: BroadcastKind = "popup";
  private closedTimer: number | undefined;
  private caption = { title: "", path: "" };
  private opening: Promise<void> | null = null;

  constructor(
    private readonly screen: Screen,
    private readonly home: HTMLElement,
    /** 画面を container に移す（再生位置を保つ処理を含む） */
    private readonly mount: (container: HTMLElement) => void,
    private readonly onChange: (open: boolean) => void,
  ) {
    // このページを閉じたら別ウィンドウも閉じる
    window.addEventListener("pagehide", () => this.close());
  }

  get isOpen(): boolean {
    return this.win !== null && !this.win.closed;
  }

  get currentKind(): BroadcastKind {
    return this.kind;
  }

  open(kind: BroadcastKind): Promise<void> {
    if (this.opening) return this.opening;
    const p = this.doOpen(kind).finally(() => {
      if (this.opening === p) this.opening = null;
    });
    this.opening = p;
    return p;
  }

  private async doOpen(kind: BroadcastKind): Promise<void> {
    const title = this.caption.title;
    if (this.isOpen) {
      if (this.kind === kind) {
        this.win!.focus();
        return;
      }
      this.close();
    }
    const { width, height } = this.screen.outerSize;
    let win: Window | null;
    if (kind === "pip") {
      win = await window.documentPictureInPicture!.requestWindow({ width, height });
      prepare(win, title || "ニコ生タイピング");
    } else {
      // 空のウィンドウ（about:blank）ではなく、このサイトのページを開く。アドレス欄に about:blank と出ないように
      win = await openStyledPopup("namatyping-screen", width, height, title || "ニコ生タイピング");
    }
    this.win = win;
    this.kind = kind;

    const doc = win.document;
    Object.assign(doc.body.style, { margin: "0", background: "#000", overflow: "hidden" });
    const container = doc.createElement("div");
    container.className = "nt-broadcast";
    doc.body.append(container);
    this.mount(container);
    this.fit();
    this.setCaption(this.caption.title, this.caption.path);

    // 閉じたのが今のウィンドウのときだけ戻す（配信用ウィンドウから最前面へ切り替えると、
    // 閉じた古いウィンドウの pagehide が、新しいウィンドウを開いたあとで届く）
    win.addEventListener("pagehide", () => {
      if (this.win === win) this.returnHome();
    });
    // pagehide が来ない場合に備えて、閉じたかを見張る
    clearInterval(this.closedTimer);
    this.closedTimer = window.setInterval(() => {
      if (this.win?.closed) this.returnHome();
    }, 500);
    this.onChange(true);
  }

  /** 画面の大きさが変わったら、ウィンドウの大きさを合わせる */
  fit(): void {
    const win = this.win;
    if (!win || win.closed) return;
    const { width, height } = this.screen.outerSize;
    const dw = width - win.innerWidth;
    const dh = height - win.innerHeight;
    if (dw !== 0 || dh !== 0) {
      try {
        win.resizeBy(dw, dh);
      } catch {
        // 大きさを変えられないウィンドウもある（Picture-in-Picture はユーザー操作が必要）
      }
    }
  }

  /**
   * ウィンドウのタイトルと、アドレス欄に出す文字を変える（Web 版で追加）。
   * アドレス欄そのものは消せないので、URL のパスに文字を入れて見せる（/play/screen/〈文字〉）。
   * path を空にすると /play/screen に戻す。最前面ウィンドウにはアドレス欄がないので、タイトルだけ。
   * Chrome はアドレス欄の空白を %20 のまま見せるので、空白（全角も）は _ にする。/ ? # % \ も %2F などで見えるので _ にする。
   */
  setCaption(title: string, path = ""): void {
    this.caption = { title, path };
    const win = this.win;
    if (!win || win.closed) return;
    win.document.title = title || "ニコ生タイピング";
    if (this.kind !== "popup") return;
    try {
      const text = path.trim().replace(/[\s\u3000/?#%\\]+/g, "_");
      win.history.replaceState(null, "", text ? `${SCREEN_PATH}/${encodeURIComponent(text)}` : SCREEN_PATH);
    } catch {
      // 変えられなくても、配信には差し支えない
    }
  }

  close(): void {
    const win = this.win;
    this.returnHome();
    win?.close();
  }

  /** 画面をこのページに戻す */
  private returnHome(): void {
    if (!this.win) return;
    clearInterval(this.closedTimer);
    this.win = null;
    this.mount(this.home);
    this.onChange(false);
  }
}

/** このページのスタイルシートを別ウィンドウ用に複製する（開発時は <style>、本番は <link>） */
function copyStyles(): Node[] {
  const nodes: Node[] = [];
  for (const el of document.querySelectorAll<HTMLLinkElement | HTMLStyleElement>('link[rel="stylesheet"], style')) {
    if (el instanceof HTMLLinkElement) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = el.href; // 絶対 URL
      nodes.push(link);
    } else {
      const style = document.createElement("style");
      style.textContent = el.textContent;
      nodes.push(style);
    }
  }
  return nodes;
}
