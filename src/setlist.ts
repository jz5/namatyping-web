/**
 * セットリスト（Web 版で追加）
 *
 * 何曲か続けて遊ぶ配信のために、読み込んだ曲を並べておき、順に読み込めるようにする。
 * 曲のファイルはブラウザの中にあるものを指すだけ。Chrome・Edge でフォルダやファイルのハンドルがあるときは、
 * リストをブラウザに保存しておき、ページを読み込み直したあと、許可をもらって復元できる（src/setlistStore.ts）。
 * ハンドルのないブラウザ（Firefox・Safari など）では、ページを読み込み直すと消える。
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
  /** 難易度（1〜10。ふだんは 1〜5。わからなければ undefined） */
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
  /** 流している曲を、ランキングを出さずに終えて（採点はする）、次の曲を読み込む */
  finishAndNext(next: SetlistItem | null): void;
  /** フォルダを選んで曲をまとめて追加する */
  addFolder?(): void;
  /** 保存してある前回のセットリストを復元する */
  restore?(): void;
  /** 保存してある前回のセットリストを、復元せずに消す */
  discardSaved?(): void;
  /** リストの並び・項目が変わったとき（保存用） */
  onListChange?(items: readonly SetlistItem[]): void;
  /** カウントダウン中など、曲の読み込みやランキング操作を止めたいとき true */
  isBusy?(): boolean;
}

/** セットリストの欄 */
export class SetlistPanel {
  readonly list = new Setlist();
  /** 使い方を手で開け閉めしたか（したら、自動では開かない） */
  private stepsTouched = false;
  /** 復元できる前回のセットリストの曲数 */
  private savedCount = 0;
  private readonly ol = document.createElement("ol");
  private readonly addButton: HTMLButtonElement;
  private readonly addFolderButton: HTMLButtonElement | null = null;
  private readonly restoreButton: HTMLButtonElement | null = null;
  private readonly discardButton: HTMLButtonElement | null = null;
  private readonly restoreRow: HTMLElement | null = null;
  private readonly nextButton: HTMLButtonElement;
  private readonly skipButton: HTMLButtonElement;
  private readonly skipRow: HTMLElement;
  private readonly nextInfo = document.createElement("p");
  private readonly steps = document.createElement("details");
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
      this.notifyChange();
      this.render();
    });
    if (this.actions.addFolder) {
      this.addFolderButton = button("folder", "フォルダからまとめて追加", () => this.actions.addFolder!());
      this.addFolderButton.title = "フォルダからまとめて追加：曲が入った親フォルダを選び、中の曲をまとめてセットリストに追加します";
    }
    if (this.actions.restore) {
      this.restoreButton = button("files", "前回のセットリストを復元", () => this.actions.restore!());
      this.restoreButton.title = "前回のセットリストを復元：前回のセットリストをブラウザから復元します（ファイル読み取りの許可が必要です）";
      const restoreButtons = [this.restoreButton];
      if (this.actions.discardSaved) {
        this.discardButton = button("trash", "前回の分を消す", () => this.actions.discardSaved!());
        this.discardButton.title = "前回の分を消す：前回のセットリストを復元せずに消します。消すまでは、今のリストは保存しません";
        restoreButtons.push(this.discardButton);
      }
      this.restoreRow = row(...restoreButtons);
      this.restoreRow.hidden = true;
    }
    this.nextButton = button("play", "次の曲を読み込む", () => {
      const next = this.list.next;
      if (next) this.actions.load(next);
    });
    this.skipButton = button("stop", "終了して次の曲へ", () => this.actions.finishAndNext(this.list.next));
    this.skipButton.className = "setlist-finish";
    this.skipButton.title =
      "終了して次の曲へ：この曲のランキングは出さずに終えて、次の曲を読み込みます。点数は採点して、通しの合計に入れます。最後に「通しのランキングを表示」で、まとめてランキングを出せます";
    this.nextInfo.className = "setlist-next";
    this.skipRow = row(this.skipButton);
    const empty = document.createElement("p");
    empty.className = "setlist-empty";
    empty.textContent = this.addFolderButton
      ? "まだ曲がありません。曲を読み込んで追加するか、フォルダからまとめて追加してください。"
      : "まだ曲がありません。曲を読み込んで追加してください。";

    // 手順（曲がないときは開いておく）
    const summary = document.createElement("summary");
    summary.textContent = "使い方";
    const ol = document.createElement("ol");
    ol.className = "setlist-steps";
    for (const t of [
      "流す曲を順に読み込み、そのつど「今の曲を追加」を押す",
      "1 曲目の曲名を押して読み込み、「開始」",
      "曲が終わったら「終了してランキング」。ランキングが出る",
      "「次の曲を読み込む」→「開始」をくり返す",
      "最後に「通しのランキングを表示」で、全曲の合計点数のランキング",
    ]) {
      const li = document.createElement("li");
      li.textContent = t;
      ol.append(li);
    }
    const note = document.createElement("small");
    note.textContent =
      "曲ごとのランキングを出さずに続けるときは、3・4 の代わりに、曲の再生中に出る「終了して次の曲へ」を押します。点数は合計に入るので、最後に通しのランキングでまとめて発表できます。";
    this.steps.append(summary, ol, note);
    this.steps.className = "setlist-help";

    const totalHead = document.createElement("h3");
    totalHead.textContent = "通しのランキング";
    this.totalInfo.className = "setlist-total";
    this.totalButton = button("trophy", "通しのランキングを表示", () => this.game.showTotalRanking());
    this.totalButton.title = "通しのランキング：何曲か続けたときの合計点数のランキングを、配信用の画面に出します";
    this.resetButton = button("trash", "記録をクリア", () => this.actions.clearRecords());
    this.resetButton.title = "記録をクリア：前回順位と、通しの合計点数を消します";

    const extraRows: HTMLElement[] = [];
    if (this.addFolderButton) extraRows.push(row(this.addFolderButton));
    if (this.restoreRow) extraRows.push(this.restoreRow);
    root.replaceChildren(
      h,
      this.steps,
      this.ol,
      empty,
      row(this.addButton, this.nextButton),
      ...extraRows,
      this.nextInfo,
      this.skipRow,
      totalHead,
      this.totalInfo,
      row(this.totalButton),
      row(this.resetButton),
    );
    summary.addEventListener("click", () => (this.stepsTouched = true));
    game.on("state", () => this.render());
    game.on("lyrics", () => this.render());
    game.on("ranking", () => this.render());
    this.render();
  }

  private notifyChange(): void {
    this.actions.onListChange?.(this.list.items);
  }

  /** 復元できる前回のセットリストの曲数を知らせる */
  setSavedCount(count: number): void {
    this.savedCount = count;
    this.render();
  }

  /** 曲をまとめて追加する（フォルダ一括追加・復元用）。追加した件数を返す */
  addItems(entries: readonly { title: string; source: FileSource; file: string; level?: number }[], save = true): number {
    const before = this.list.items.length;
    for (const e of entries) this.list.add(e.title, e.source, e.file, e.level);
    const added = this.list.items.length - before;
    if (save && added > 0) this.notifyChange();
    this.render();
    return added;
  }

  /** 読み込んだ曲を知らせる（今の曲の印を付ける） */
  loaded(source: FileSource, file: string): void {
    this.list.markLoaded(source, file);
    this.render();
  }

  render(): void {
    const g = this.game;
    const busy = g.playing || (this.actions.isBusy?.() ?? false);
    this.ol.replaceChildren(
      ...this.list.items.map((item, i) => {
        const li = document.createElement("li");
        li.classList.toggle("current", item === this.list.current);
        const load = document.createElement("button");
        load.type = "button";
        load.className = "setlist-title";
        // 曲名は長ければ … で切り、難易度は右端にいつも見せる
        const name = document.createElement("span");
        name.className = "setlist-name";
        name.textContent = item.title || item.file;
        load.append(name);
        if (item.level) {
          const lv = document.createElement("span");
          lv.className = "setlist-level";
          lv.textContent = `★${item.level}`;
          lv.title = `難易度 ${item.level}`;
          load.append(lv);
        }
        load.title = `${item.title || item.file}\nこの曲を読み込みます`;
        load.disabled = busy;
        load.addEventListener("click", () => this.actions.load(item));
        const up = iconButton("chevronUp", "上へ", i === 0, () => {
          this.list.move(item, -1);
          this.notifyChange();
          this.render();
        });
        const down = iconButton("chevronDown", "下へ", i === this.list.items.length - 1, () => {
          this.list.move(item, 1);
          this.notifyChange();
          this.render();
        });
        const del = iconButton("close", "セットリストから外す", false, () => {
          this.list.remove(item);
          this.notifyChange();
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
    if (this.addFolderButton) this.addFolderButton.disabled = busy;
    if (this.restoreRow && this.restoreButton) {
      // 復元するか消すかを選ぶまで出しておく（今のリストがあれば、復元した曲はその後ろに足す）
      this.restoreRow.hidden = this.savedCount === 0;
      this.restoreButton.disabled = busy;
      if (this.discardButton) this.discardButton.disabled = busy;
      this.restoreButton.lastChild!.textContent = `前回のセットリストを復元（${this.savedCount} 曲）`;
    }
    this.nextButton.disabled = busy || !this.list.next;
    this.skipRow.hidden = !g.playing;
    this.skipButton.lastChild!.textContent = this.list.next ? "終了して次の曲へ" : "ランキングなしで終了";
    const next = this.list.next;
    this.nextInfo.textContent = next ? `次の曲：${next.title || next.file}` : this.list.items.length > 0 && this.list.current ? "これが最後の曲です" : "";
    this.nextInfo.hidden = this.nextInfo.textContent === "";
    if (!this.stepsTouched) this.steps.open = this.list.items.length === 0;
    const people = [...g.members.values()].filter((m) => m.totalScore > 0).length;
    // 流している曲は、終えるまで点数が合計に入らないので数えない
    const songs = g.songsInTotal - (g.playing ? 1 : 0);
    this.totalInfo.textContent = songs > 0 ? `${songs} 曲・${people} 人の合計` : g.playing ? "曲を終えると、合計に入ります" : "まだ曲を流していません";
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
