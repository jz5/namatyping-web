/**
 * セットリストの並び（src/setlist.ts の Setlist）
 */
import { describe, expect, it } from "vitest";
import { sourceFromFiles } from "../src/core/files";
import { Setlist } from "../src/setlist";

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
});
