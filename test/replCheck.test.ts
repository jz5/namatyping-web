/**
 * 置換後歌詞のチェック（src/replCheck.ts）
 */
import { describe, expect, it } from "vitest";
import { countUnreplacedWords, hasUnreplacedKanji, missingReplTemplate, splitKanjiSegments } from "../src/replCheck";

describe("置換後歌詞のチェック", () => {
  it("漢字（々〆〇・サロゲートペア漢字を含む）が残っているかを判定する", () => {
    expect(hasUnreplacedKanji("ひらがな")).toBe(false);
    expect(hasUnreplacedKanji("hello123")).toBe(false);
    expect(hasUnreplacedKanji("夜ぞら")).toBe(true);
    expect(hasUnreplacedKanji("人々")).toBe(true);
    expect(hasUnreplacedKanji("𠮟る")).toBe(true);
  });

  it("漢字の塊とそれ以外に分ける", () => {
    expect(splitKanjiSegments("あさ陽を浴びて")).toEqual([
      { text: "あさ", kanji: false },
      { text: "陽", kanji: true },
      { text: "を", kanji: false },
      { text: "浴", kanji: true },
      { text: "びて", kanji: false },
    ]);
  });

  it("置換漏れ候補の語数と、重複を除いたひな形を作る", () => {
    const lines = [
      { yomi: ["きぼう", "夜空の星", "うたおう"] },
      { yomi: ["夜空", "星々"] },
    ];
    expect(countUnreplacedWords(lines)).toBe(3);
    expect(missingReplTemplate(lines)).toBe("夜空,\r\n星,\r\n星々,\r\n");
  });
});
