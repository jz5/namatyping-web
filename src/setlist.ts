/**
 * セットリスト（Web 版で追加）
 *
 * 何曲か続けて遊ぶ配信のために、読み込んだ曲を並べておき、順に読み込めるようにする。
 * 曲のファイルはブラウザの中にあるものを指すだけなので、ページを読み込み直すと消える。
 * 通しのランキング（何曲かの合計点数）を出すボタンも、ここに置く。
 */
import type { FileSource } from "./core/files";
import type { Game } from "./core/game";
import { icon, type IconName } from "./icons";

export interface SetlistItem {
  key: number;
  title: string;
  source: FileSource;
  /** 読み込むファイル（XML または LRC） */
  file: string;
  /** 難易度（1〜5。わからなければ undefined） */
  level?: number;
}

/** 並びの操作（DOM を持たない。テストしやすいように分ける） */
export class Setlist {
  readonly items: SetlistItem[] = [];
  /** 読み込んでいる曲（セットリストの曲でなければ null） */
  current: SetlistItem | null = null;
  private nextKey = 1;

  add(title: string, source: FileSource, file: string, level?: number): SetlistItem {
    // 同じ曲を続けて足さない
    const same = this.items.find((i) => i.source === source && i.file === file);
    if (same) return same;
    const item = { key: this.nextKey++, title, source, file, level };
    this.items.push(item);
    return item;
  }

  remove(item: SetlistItem): void {
    const i = this.items.indexOf(item);
    if (i >= 0) this.items.splice(i, 1);
    if (this.current === item) this.current = null;
  }

  move(item: SetlistItem, d: -1 | 1): void {
    const i = this.items.indexOf(item);
    const j = i + d;
    if (i < 0 || j < 0 || j >= this.items.length) return;
    [this.items[i], this.items[j]] = [this.items[j], this.items[i]];
  }

  /** 次に読み込む曲。今の曲がリストにないときは先頭 */
  get next(): SetlistItem | null {
    if (this.items.length === 0) return null;
    const i = this.current ? this.items.indexOf(this.current) : -1;
    return this.items[i + 1] ?? null;
  }

  /** 読み込んだ曲を、リストの中の曲なら今の曲にする */
  markLoaded(source: FileSource, file: string): void {
    this.current = this.items.find((i) => i.source === source && i.file === file) ?? null;
  }
}

export interface SetlistActions {
  /** 曲を読み込む */
  load(item: SetlistItem): void;
  /** 今読み込んでいる曲（なければ null） */
  loaded(): { title: string; source: FileSource; file: string; level?: number } | null;
  /** 前回順位と合計点数を消す（確かめてから） */
  clearRecords(): void;
}

/** セットリストの欄 */
export class SetlistPanel {
  readonly list = new Setlist();
  private readonly ol = document.createElement("ol");
  private readonly addButton: HTMLButtonElement;
  private readonly nextButton: HTMLButtonElement;
  private readonly totalButton: HTMLButtonElement;
  private readonly resetButton: HTMLButtonElement;
  private readonly totalInfo = document.createElement("p");

  constructor(
    private readonly game: Game,
    readonly root: HTMLElement,
    private readonly actions: SetlistActions,
  ) {
    const h = document.createElement("h2");
    h.textContent = "セットリスト";
    this.ol.className = "setlist";
    this.addButton = button("plus", "今の曲を追加", () => {
      const s = this.actions.loaded();
      if (!s) return;
      const item = this.list.add(s.title, s.source, s.file, s.level);
      this.list.current = item;
      this.render();
    });
    this.nextButton = button("play", "次の曲を読み込む", () => {
      const next = this.list.next;
      if (next) this.actions.load(next);
    });
    const empty = document.createElement("p");
    empty.className = "setlist-empty";
    empty.textContent = "曲を読み込んで「今の曲を追加」を押すと、ここに並びます。ページを読み込み直すと消えます。";

    const totalHead = document.createElement("h3");
    totalHead.textContent = "通しのランキング";
    this.totalInfo.className = "setlist-total";
    this.totalButton = button("trophy", "通しのランキングを表示", () => this.game.showTotalRanking());
    this.totalButton.title = "通しのランキング：何曲か続けたときの合計点数のランキングを、配信用の画面に出します";
    this.resetButton = button("trash", "記録をクリア", () => this.actions.clearRecords());
    this.resetButton.title = "記録をクリア：前回順位と、通しの合計点数を消します";

    root.replaceChildren(h, this.ol, empty, row(this.addButton, this.nextButton), totalHead, this.totalInfo, row(this.totalButton), row(this.resetButton));
    game.on("state", () => this.render());
    game.on("lyrics", () => this.render());
    game.on("ranking", () => this.render());
    this.render();
  }

  /** 読み込んだ曲を知らせる（今の曲の印を付ける） */
  loaded(source: FileSource, file: string): void {
    this.list.markLoaded(source, file);
    this.render();
  }

  render(): void {
    const g = this.game;
    const busy = g.playing;
    this.ol.replaceChildren(
      ...this.list.items.map((item, i) => {
        const li = document.createElement("li");
        li.classList.toggle("current", item === this.list.current);
        const load = document.createElement("button");
        load.type = "button";
        load.className = "setlist-title";
        load.textContent = item.title || item.file;
        if (item.level) {
          const lv = document.createElement("span");
          lv.className = "setlist-level";
          lv.textContent = `★${item.level}`;
          lv.title = `難易度 ${item.level}（5 段階）`;
          load.append(lv);
        }
        load.title = "この曲を読み込みます";
        load.disabled = busy;
        load.addEventListener("click", () => this.actions.load(item));
        const up = iconButton("chevronUp", "上へ", i === 0, () => {
          this.list.move(item, -1);
          this.render();
        });
        const down = iconButton("chevronDown", "下へ", i === this.list.items.length - 1, () => {
          this.list.move(item, 1);
          this.render();
        });
        const del = iconButton("close", "セットリストから外す", false, () => {
          this.list.remove(item);
          this.render();
        });
        li.append(load, up, down, del);
        if (item === this.list.current) li.setAttribute("aria-current", "true");
        return li;
      }),
    );
    (this.root.querySelector(".setlist-empty") as HTMLElement).hidden = this.list.items.length > 0;
    const loaded = this.actions.loaded();
    this.addButton.disabled = !loaded || this.list.items.some((i) => i.source === loaded.source && i.file === loaded.file);
    this.nextButton.disabled = busy || !this.list.next;
    const people = [...g.members.values()].filter((m) => m.totalScore > 0).length;
    this.totalInfo.textContent = g.songsInTotal > 0 ? `${g.songsInTotal} 曲・${people} 人の合計` : "まだ曲を流していません";
    this.totalButton.disabled = busy || people === 0;
    this.resetButton.disabled = busy || !g.hasRecords;
  }
}

function row(...children: HTMLElement[]): HTMLElement {
  const d = document.createElement("div");
  d.className = "cp-row";
  d.append(...children);
  return d;
}

function button(name: IconName, text: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.append(icon(name), document.createTextNode(text));
  b.addEventListener("click", onClick);
  return b;
}

function iconButton(name: IconName, label: string, disabled: boolean, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "icon-only small";
  b.append(icon(name));
  b.setAttribute("aria-label", label);
  b.title = label;
  b.disabled = disabled;
  b.addEventListener("click", onClick);
  return b;
}
