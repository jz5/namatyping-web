// @vitest-environment jsdom
/**
 * XML が指す動画・音声がないときに、歌詞ファイルと同じ名前のものを使う（Web 版で追加）
 */
import { describe, expect, it } from "vitest";
import { loadLyrics } from "../src/core/lyrics";
import { sourceFromFiles } from "../src/core/files";

const xml = (media: string) => `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:ntype="http://namaalert.jp/namatyping">
  <entry>
    <title>曲</title>
    <link rel="alternate" type="text/plain" href="song.lrc"/>
    <link rel="enclosure" type="text/plain" href="song.repl.txt"/>
    ${media}
  </entry>
</feed>`;
const base = [new File(["[00:01:00]あいう[00:02:00]"], "song.lrc"), new File(["漢,かん"], "song.repl.txt")];

describe("XML の動画・音声", () => {
  it("XML が指すファイルがなければ、同じ名前の動画・音声を使う（変換した MP4 など）", async () => {
    const files = [new File([xml('<link rel="enclosure" type="audio/mpeg" href="song.mp3"/>')], "song.xml"), ...base, new File(["x"], "song.mp4")];
    const { lyrics } = await loadLyrics(sourceFromFiles(files), "song.xml");
    expect(lyrics?.videoFile).toBe("song.mp4");
  });

  it("XML が指すファイルがあれば、それを使う", async () => {
    const files = [new File([xml('<link rel="enclosure" type="audio/mpeg" href="song.mp3"/>')], "song.xml"), ...base, new File(["x"], "song.mp3"), new File(["x"], "song.mp4")];
    const { lyrics } = await loadLyrics(sourceFromFiles(files), "song.xml");
    expect(lyrics?.soundFile).toBe("song.mp3");
    expect(lyrics?.videoFile).toBeUndefined();
  });

  it("どこにもなければ、Windows 版と同じお知らせ", async () => {
    const files = [new File([xml("")], "song.xml"), ...base];
    const { lyrics, message } = await loadLyrics(sourceFromFiles(files), "song.xml");
    expect(lyrics).toBeNull();
    expect(message).toBe("動画またはサウンドファイルがありません");
  });
});
