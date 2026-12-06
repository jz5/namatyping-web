/**
 * 操作パネル（Web 版で追加）
 *
 * 配信用の画面にマウスを乗せると出るボタン（ログ・歌詞・ランキング）と同じ操作を、画面の横に常に出す。
 * パネルは操作するページにだけ置き、配信用ウィンドウには移さないので、配信には映らない。
 * パネルを出している間は、画面の上のボタンを出さない（Screen の nt-no-toolbars）。
 */
import type { Game } from "./core/game";
import { LIMITS, type Settings } from "./core/settings";
import { icon, type IconName } from "./icons";

/** 画面の大きさの候補（設定ダイアログの候補と同じ） */
export const SIZE_PRESETS: readonly (readonly [number, number])[] = [
  [800, 450],
  [1280, 720],
  [640, 480],
];

type FontKey = "messageFontSize" | "lyricFontSize" | "rankingFontSize";
type ToggleKey = "showNameEntryMessages" | "showPointMessages" | "showFilteredMessages";

export class ControlPanel {
  private readonly toggles: { key: ToggleKey; el: HTMLButtonElement }[] = [];
  private readonly fonts: { key: FontKey; value: HTMLElement; down: HTMLButtonElement; up: HTMLButtonElement }[] = [];
  private readonly lineCount = document.createElement("select");
  private readonly size = document.createElement("select");
  private readonly stretch = document.createElement("select");

  constructor(
    private readonly game: Game,
    readonly root: HTMLElement,
  ) {
    root.replaceChildren();
    root.append(
      heading("画面の操作"),
      this.section(
        "ログ",
        row(
          this.toggle("名前設定", "名前設定のメッセージを表示", "showNameEntryMessages"),
          this.toggle("採点", "採点のメッセージを表示", "showPointMessages"),
          this.toggle("コメント", "表示するコメントを表示", "showFilteredMessages"),
        ),
        this.fontRow("messageFontSize", "ログ"),
        row(textIconButton("trash", "ログを消す", () => game.clearMessages())),
      ),
      this.section("歌詞", this.fontRow("lyricFontSize", "歌詞"), this.lineRow()),
      this.section("ランキング", this.fontRow("rankingFontSize", "ランキング")),
      this.section("表示", this.sizeRow(), this.stretchRow()),
      note("操作パネルをこの画面に表示しているあいだは、配信用の画面に操作用のボタンを表示しません（ボタンが配信に映りません）"),
    );
    game.on("settings", () => this.render());
    this.render();
  }

  private render(): void {
    const s = this.game.settings;
    this.root.hidden = !s.showControlPanel;
    for (const t of this.toggles) t.el.setAttribute("aria-pressed", String(s[t.key]));
    for (const f of this.fonts) {
      f.value.textContent = String(s[f.key]);
      f.down.disabled = !this.game.canChangeFontSize(f.key, -1);
      f.up.disabled = !this.game.canChangeFontSize(f.key, 1);
    }
    this.lineCount.value = String(s.recentLyricLineCount);
    this.renderSize(s);
    this.stretch.value = s.mediaStretch;
  }

  /** 候補にない大きさ（設定ダイアログで入れたもの）も、選んだ状態で出す */
  private renderSize(s: Settings): void {
    const value = `${s.windowWidth}x${s.windowHeight}`;
    const presets = SIZE_PRESETS.map(([w, h]) => `${w}x${h}`);
    const custom = presets.includes(value) ? [] : [value];
    const options = [...presets, ...custom];
    if ([...this.size.options].map((o) => o.value).join() !== options.join()) {
      this.size.replaceChildren(...options.map((v) => new Option(v.replace("x", "×"), v)));
    }
    this.size.value = value;
  }

  private sizeRow(): HTMLElement {
    const sel = this.size;
    sel.title = "画面の大きさ（幅×高さ）。ほかの大きさは、設定の「画面」で数字で指定できます";
    sel.addEventListener("change", () => {
      const [width, height] = sel.value.split("x").map(Number);
      this.game.updateSettings({ windowWidth: width, windowHeight: height });
    });
    return labeled("大きさ", sel);
  }

  private stretchRow(): HTMLElement {
    const sel = this.stretch;
    sel.title = "曲の画像・動画の表示方法";
    sel.add(new Option("縦横比を保つ", "uniform"));
    sel.add(new Option("引き伸ばす", "fill"));
    sel.addEventListener("change", () => this.game.updateSettings({ mediaStretch: sel.value as Settings["mediaStretch"] }));
    return labeled("背景", sel);
  }

  private section(title: string, ...children: HTMLElement[]): HTMLElement {
    const sec = document.createElement("section");
    const h = document.createElement("h3");
    h.textContent = title;
    sec.append(h, ...children);
    return sec;
  }

  private toggle(label: string, title: string, key: ToggleKey): HTMLButtonElement {
    const b = button(label, title, () => this.game.updateSettings({ [key]: !this.game.settings[key] }));
    this.toggles.push({ key, el: b });
    return b;
  }

  private fontRow(key: FontKey, what: string): HTMLElement {
    const down = button("−", `${what}の文字を小さく`, () => this.game.changeFontSize(key, -1));
    const up = button("＋", `${what}の文字を大きく`, () => this.game.changeFontSize(key, 1));
    const value = document.createElement("output");
    value.className = "cp-value";
    value.title = `${what}の文字の大きさ`;
    this.fonts.push({ key, value, down, up });
    const label = document.createElement("span");
    label.className = "cp-label";
    label.textContent = "文字";
    return row(label, down, value, up);
  }

  private lineRow(): HTMLElement {
    const sel = this.lineCount;
    sel.title = "歌詞を表示する行数";
    for (let i = 1; i <= LIMITS.maxRecentLyricLineCount; i++) sel.add(new Option(`${i} 行`, String(i)));
    sel.addEventListener("change", () => this.game.updateSettings({ recentLyricLineCount: Number(sel.value) }));
    return labeled("行数", sel);
  }
}

function labeled(text: string, control: HTMLElement): HTMLElement {
  const label = document.createElement("label");
  label.className = "cp-row";
  const span = document.createElement("span");
  span.className = "cp-label";
  span.textContent = text;
  label.append(span, control);
  return label;
}

function note(text: string): HTMLElement {
  const p = document.createElement("p");
  p.className = "cp-note";
  p.textContent = text;
  return p;
}

function heading(title: string): HTMLElement {
  const h = document.createElement("header");
  const t = document.createElement("h2");
  t.textContent = title;
  h.append(t);
  return h;
}

function row(...children: HTMLElement[]): HTMLElement {
  const r = document.createElement("div");
  r.className = "cp-row";
  r.append(...children);
  return r;
}

function button(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.title = title;
  b.addEventListener("click", onClick);
  return b;
}

function textIconButton(name: IconName, label: string, onClick: () => void): HTMLButtonElement {
  const b = button(label, label, onClick);
  b.prepend(icon(name));
  return b;
}
