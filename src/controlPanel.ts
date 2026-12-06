/**
 * 操作パネル（Web 版で追加）
 *
 * 配信用の画面にマウスを乗せると出るボタン（ログ・歌詞・ランキング）と同じ操作を、画面の横に常に出す。
 * パネルは操作するページにだけ置き、配信用ウィンドウには移さないので、配信には映らない。
 * パネルを出している間は、画面の上のボタンを出さない（Screen の nt-no-toolbars）。
 */
import type { Game } from "./core/game";
import { LIMITS } from "./core/settings";

type FontKey = "messageFontSize" | "lyricFontSize" | "rankingFontSize";
type ToggleKey = "showNameEntryMessages" | "showPointMessages" | "showFilteredMessages";

export class ControlPanel {
  private readonly toggles: { key: ToggleKey; el: HTMLButtonElement }[] = [];
  private readonly fonts: { key: FontKey; value: HTMLElement; down: HTMLButtonElement; up: HTMLButtonElement }[] = [];
  private readonly lineCount = document.createElement("select");

  constructor(
    private readonly game: Game,
    readonly root: HTMLElement,
  ) {
    root.replaceChildren();
    root.append(
      heading("画面の操作", "このパネルは配信に映りません"),
      this.section(
        "ログ",
        row(
          this.toggle("名前設定", "名前設定のメッセージを表示", "showNameEntryMessages"),
          this.toggle("採点", "採点のメッセージを表示", "showPointMessages"),
          this.toggle("コメント", "表示するコメントを表示", "showFilteredMessages"),
        ),
        this.fontRow("messageFontSize", "ログ", button("消す", "ログを消す", () => game.clearMessages())),
      ),
      this.section("歌詞", this.fontRow("lyricFontSize", "歌詞"), this.lineRow()),
      this.section("ランキング", this.fontRow("rankingFontSize", "ランキング")),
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

  private fontRow(key: FontKey, what: string, extra?: HTMLElement): HTMLElement {
    const down = button("−", `${what}の文字を小さく`, () => this.game.changeFontSize(key, -1));
    const up = button("＋", `${what}の文字を大きく`, () => this.game.changeFontSize(key, 1));
    const value = document.createElement("output");
    value.className = "cp-value";
    value.title = `${what}の文字の大きさ`;
    this.fonts.push({ key, value, down, up });
    const label = document.createElement("span");
    label.className = "cp-label";
    label.textContent = "文字";
    const r = row(label, down, value, up);
    if (extra) {
      extra.classList.add("cp-end");
      r.append(extra);
    }
    return r;
  }

  private lineRow(): HTMLElement {
    const sel = this.lineCount;
    sel.title = "歌詞を表示する行数";
    for (let i = 1; i <= LIMITS.maxRecentLyricLineCount; i++) sel.add(new Option(`${i} 行`, String(i)));
    sel.addEventListener("change", () => this.game.updateSettings({ recentLyricLineCount: Number(sel.value) }));
    const label = document.createElement("label");
    label.className = "cp-row";
    const text = document.createElement("span");
    text.className = "cp-label";
    text.textContent = "行数";
    label.append(text, sel);
    return label;
  }
}

function heading(title: string, note: string): HTMLElement {
  const h = document.createElement("header");
  const t = document.createElement("h2");
  t.textContent = title;
  const n = document.createElement("p");
  n.textContent = note;
  h.append(t, n);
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
