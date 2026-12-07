// @vitest-environment jsdom
/**
 * セットリストの並び（src/setlist.ts の Setlist / SetlistPanel）
 */
import { describe, expect, it } from "vitest";
import { sourceFromFiles } from "../src/core/files";
import { Game } from "../src/core/game";
import { Setlist, SetlistPanel } from "../src/setlist";

describe("セットリスト", () => {
  const a = sourceFromFiles([]);
  const b = sourceFromFiles([]);

  it("足す・同じ曲は 2 度足さない・並べ替える・外す", () => {
    const l = new Setlist();
    const x = l.add("曲 A", a, "a.lrc");
    const y = l.add("曲 B", b, "b.lrc");
    expect(l.add("曲 A", a, "a.lrc")).toBe(x);
    expect(l.items.map((i) => i.title)).toEqual(["曲 A", "曲 B"]);
    l.move(y, -1);
    expect(l.items.map((i) => i.title)).toEqual(["曲 B", "曲 A"]);
    l.move(y, -1); // 先頭より前へは動かない
    expect(l.items[0]).toBe(y);
    l.remove(y);
    expect(l.items).toEqual([x]);
  });

  it("次の曲：今の曲の次。リストにない曲を読み込んでいるときは先頭", () => {
    const l = new Setlist();
    const x = l.add("曲 A", a, "a.lrc");
    const y = l.add("曲 B", b, "b.lrc");
    expect(l.next).toBe(x);
    l.markLoaded(a, "a.lrc");
    expect(l.current).toBe(x);
    expect(l.next).toBe(y);
    l.markLoaded(b, "b.lrc");
    expect(l.next).toBeNull();
    l.markLoaded(sourceFromFiles([]), "c.lrc");
    expect(l.current).toBeNull();
  });

  it("カウントダウン中（isBusy）は曲の読み込みやランキング操作を無効にする", () => {
    let busy = false;
    const game = new Game();
    const root = document.createElement("aside");
    const panel = new SetlistPanel(game, root, {
      load() {},
      loaded: () => ({ title: "曲 A", source: a, file: "a.lrc" }),
      clearRecords() {},
      finishAndNext() {},
      isBusy: () => busy,
    });
    panel.list.add("曲 A", a, "a.lrc");
    panel.render();
    const titleBtn = () => root.querySelector<HTMLButtonElement>(".setlist-title")!;
    expect(titleBtn().disabled).toBe(false);
    busy = true;
    panel.render();
    expect(titleBtn().disabled).toBe(true);
    // カウントダウン中は「終了して次の曲へ」は出さない（再生中だけ出す）
    expect(root.querySelector<HTMLElement>(".setlist-finish")!.parentElement!.hidden).toBe(true);
  });
  it("通しの合計の曲数に、流している途中の曲は数えない（点数は曲を終えてから足すため）", () => {
    const game = new Game();
    const root = document.createElement("aside");
    const panel = new SetlistPanel(game, root, {
      load() {},
      loaded: () => null,
      clearRecords() {},
      finishAndNext() {},
    });
    const info = () => [...root.querySelectorAll("p")].map((p) => p.textContent ?? "");
    panel.render();
    expect(info()).toContain("まだ曲を流していません");
    // 1 曲目を流している途中
    game.songsInTotal = 1;
    game.playing = true;
    panel.render();
    expect(info()).toContain("曲を終えると、合計に入ります");
    // 1 曲目を終えた
    game.playing = false;
    panel.render();
    expect(info()).toContain("1 曲・0 人の合計");
    // 2 曲目を流している途中は、終えた 1 曲だけ
    game.songsInTotal = 2;
    game.playing = true;
    panel.render();
    expect(info()).toContain("1 曲・0 人の合計");
  });
});
