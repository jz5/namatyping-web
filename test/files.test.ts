/**
 * 曲のファイルの読み込み元（src/core/files.ts）
 */
import { describe, expect, it } from "vitest";
import { sourceFromFileHandles, sourceFromFiles } from "../src/core/files";

/** 中身を書き換えられるファイルのハンドル（File System Access API の代わり） */
function handle(name: string, content: string) {
  const h = {
    kind: "file" as const,
    name,
    content,
    getFile: async () => new File([h.content], name),
  };
  return h;
}

describe("ファイルのハンドルから読む（Chrome・Edge でまとめて選んだ・ドロップしたとき）", () => {
  it("読むたびに開き直すので、編集後の内容を読める（歌詞の再読み込み）", async () => {
    const lrc = handle("Song.lrc", "[00:01.00]はじめ");
    const src = sourceFromFileHandles([lrc, handle("Song.repl.txt", "")] as unknown as FileSystemFileHandle[]);
    expect(src.names()).toEqual(["Song.lrc", "Song.repl.txt"]);
    expect(await (await src.get("song.LRC"))!.text()).toBe("[00:01.00]はじめ");
    lrc.content = "[00:01.00]なおした";
    expect(await (await src.get("Song.lrc"))!.text()).toBe("[00:01.00]なおした");
  });

  it("ないファイル・読めないファイルは null", async () => {
    const broken = { kind: "file", name: "a.mp3", getFile: async () => Promise.reject(new Error("NotFound")) };
    const src = sourceFromFileHandles([broken] as unknown as FileSystemFileHandle[]);
    expect(await src.get("b.mp3")).toBeNull();
    expect(await src.get("a.mp3")).toBeNull();
  });
});

describe("File の一覧から読む（ほかのブラウザ）", () => {
  it("名前の大文字・小文字と、区切りの / \\ を区別しない", async () => {
    const src = sourceFromFiles([new File(["x"], "Song.LRC")]);
    expect(await src.get("./song.lrc")).not.toBeNull();
    expect(await src.get("other.lrc")).toBeNull();
  });
});
