// @vitest-environment jsdom
/**
 * フォントの名前の読み取り（src/fontNames.ts）と、フォントの選択（src/fontPicker.ts）
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bufferReader, readFontNames } from "../src/fontNames";
import { FontCatalog, FontPicker, normalizeForSearch } from "../src/fontPicker";
import { buildCollection, buildFont } from "./fontData";

describe("フォントファイルから名前を読む", () => {
  it("英語と日本語のファミリー名・PostScript 名を読む", async () => {
    const names = await readFontNames(bufferReader(buildFont({ family: "Test Gothic", postscript: "TestGothic-Regular", familyJa: "テストゴシック" })));
    expect(names).toEqual([{ postscriptName: "TestGothic-Regular", family: "Test Gothic", familyJa: "テストゴシック", japanese: true }]);
  });

  it("日本語の名前がなくても、OS/2 のコードページに JIS があれば日本語のフォント", async () => {
    const [n] = await readFontNames(bufferReader(buildFont({ family: "Kana Sans", postscript: "KanaSans", jis: true })));
    expect(n).toMatchObject({ familyJa: "", japanese: true });
    const [m] = await readFontNames(bufferReader(buildFont({ family: "Latin Only", postscript: "LatinOnly" })));
    expect(m).toMatchObject({ familyJa: "", japanese: false });
  });

  it("TTC の中のフォントをそれぞれ読む", async () => {
    const names = await readFontNames(
      bufferReader(
        buildCollection([
          { family: "MS Gothic", postscript: "MS-Gothic", familyJa: "ＭＳ ゴシック" },
          { family: "MS PGothic", postscript: "MS-PGothic", familyJa: "ＭＳ Ｐゴシック" },
        ]),
      ),
    );
    expect(names.map((n) => [n.postscriptName, n.familyJa])).toEqual([
      ["MS-Gothic", "ＭＳ ゴシック"],
      ["MS-PGothic", "ＭＳ Ｐゴシック"],
    ]);
  });

  it("フォントでないファイルは空", async () => {
    expect(await readFontNames(bufferReader(new ArrayBuffer(4)))).toEqual([]);
  });
});

describe("検索の比べ方", () => {
  it("カタカナとひらがな、全角と半角、大文字と小文字を区別しない", () => {
    expect(normalizeForSearch("メイリオ")).toBe(normalizeForSearch("めいりお"));
    expect(normalizeForSearch("ＭＳ Ｐゴシック")).toBe(normalizeForSearch("msPごしっく"));
  });
});

/** queryLocalFonts の代わり */
function localFont(family: string, style: string, postscriptName: string, data: ArrayBuffer) {
  return { family, style, postscriptName, blob: vi.fn(async () => new Blob([data])) };
}

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

describe("フォントの一覧", () => {
  const installed = (f: string) => ["Meiryo", "Hiragino Sans"].includes(f);

  it("よく使う日本語のフォントのうち、入っているものを日本語の名前で出す", () => {
    const c = new FontCatalog(installed, undefined, null);
    expect(c.list.map((f) => f.name)).toEqual(["ヒラギノ角ゴシック", "メイリオ"]);
    expect(c.localSupported).toBe(false);
    expect(c.nameOf("Meiryo")).toBe("メイリオ");
    expect(c.nameOf("Unknown")).toBe("Unknown");
  });

  it("パソコンのフォントを読み、日本語の名前に置き換え、ブラウザに覚えておく", async () => {
    const tsukushi = localFont("Test Mincho", "Bold", "TestMincho-Bold", buildFont({ family: "Test Mincho", postscript: "TestMincho-Bold", familyJa: "テスト明朝" }));
    const tsukushiRegular = localFont("Test Mincho", "Regular", "TestMincho-Regular", buildFont({ family: "Test Mincho", postscript: "TestMincho-Regular", familyJa: "テスト明朝" }));
    const latin = localFont("Latin Serif", "Regular", "LatinSerif", buildFont({ family: "Latin Serif", postscript: "LatinSerif" }));
    const storage = new MemoryStorage();
    const query = async () => [tsukushi, tsukushiRegular, latin, localFont("Meiryo", "Regular", "Meiryo", new ArrayBuffer(0))];
    const c = new FontCatalog(installed, query, storage as unknown as Storage);
    expect(c.localSupported).toBe(true);
    await c.loadLocal();
    expect(c.localState).toBe("loaded");
    expect(c.list.map((f) => [f.family, f.name, f.japanese])).toEqual([
      ["Test Mincho", "テスト明朝", true],
      ["Hiragino Sans", "ヒラギノ角ゴシック", true],
      ["Meiryo", "メイリオ", true],
      ["Latin Serif", "Latin Serif", false],
    ]);
    // ファミリーごとに、標準の太さの 1 つだけを読む
    expect(tsukushiRegular.blob).toHaveBeenCalledTimes(1);
    expect(tsukushi.blob).not.toHaveBeenCalled();

    // 2 回目は覚えておいた名前を使い、ファイルを読まない
    const again = localFont("Test Mincho", "Regular", "TestMincho-Regular", new ArrayBuffer(0));
    const c2 = new FontCatalog(installed, async () => [again], storage as unknown as Storage);
    await c2.loadLocal();
    expect(again.blob).not.toHaveBeenCalled();
    expect(c2.nameOf("Test Mincho")).toBe("テスト明朝");
  });

  it("キャッシュを止めると、読み込みが終わってもブラウザに書かない（データを消すとき）", async () => {
    const storage = new MemoryStorage();
    const font = localFont("Test Mincho", "Regular", "TestMincho-Regular", buildFont({ family: "Test Mincho", postscript: "TestMincho-Regular", familyJa: "テスト明朝" }));
    const c = new FontCatalog(installed, async () => [font], storage as unknown as Storage);
    const loading = c.loadLocal();
    c.stopCaching();
    await loading;
    expect(c.nameOf("Test Mincho")).toBe("テスト明朝");
    expect(storage.data.size).toBe(0);
  });

  it("許可されなければ、失敗したことを知らせる", async () => {
    const c = new FontCatalog(installed, async () => Promise.reject(new Error("denied")), null);
    await c.loadLocal();
    expect(c.localState).toBe("failed");
  });
});

describe("フォントの選択", () => {
  let value: string;
  let picker: FontPicker;
  let catalog: FontCatalog;
  const onChange = vi.fn((family: string) => {
    value = family;
  });

  beforeEach(() => {
    document.body.replaceChildren();
    value = "";
    onChange.mockClear();
    catalog = new FontCatalog((f) => ["Meiryo", "Hiragino Sans", "Yu Gothic"].includes(f), undefined, null);
    picker = new FontPicker(catalog, "歌詞", () => value, onChange);
    document.body.append(picker.root);
  });

  const trigger = () => picker.root.querySelector<HTMLButtonElement>(".fp-trigger")!;
  const search = () => picker.root.querySelector<HTMLInputElement>(".fp-search")!;
  const options = () => [...picker.root.querySelectorAll<HTMLElement>("[role=option]")];
  const key = (k: string) => {
    const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
    search().dispatchEvent(e);
    return e;
  };

  it("今のフォントをボタンに出す。空なら既定のフォント", () => {
    expect(trigger().textContent).toBe("既定のフォント");
    value = "Meiryo";
    picker.render();
    expect(trigger().textContent).toBe("メイリオ");
    expect(trigger().getAttribute("aria-label")).toBe("歌詞のフォント：メイリオ");
  });

  it("開くと、入力済みでも検索欄は空で、すべての候補を出す。今のフォントに印を付ける", () => {
    value = "Meiryo";
    picker.render();
    trigger().click();
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(search().value).toBe("");
    expect(document.activeElement).toBe(search());
    expect(options().map((o) => o.querySelector(".fp-option-name")!.textContent)).toEqual(["既定のフォント", "ヒラギノ角ゴシック", "メイリオ", "游ゴシック"]);
    expect(options().find((o) => o.getAttribute("aria-selected") === "true")!.textContent).toContain("メイリオ");
    // 名前はそのフォントで出す
    expect(options()[2].querySelector<HTMLElement>(".fp-option-name")!.style.fontFamily).toContain("Meiryo");
  });

  it("ひらがなでも探せ、Enter で選ぶ", () => {
    trigger().click();
    search().value = "めいりお";
    search().dispatchEvent(new Event("input"));
    expect(options().map((o) => o.querySelector(".fp-option-name")!.textContent)).toEqual(["メイリオ", "「めいりお」を指定する"]);
    const e = key("Enter");
    expect(e.defaultPrevented).toBe(true); // 設定のフォームを送らない
    expect(onChange).toHaveBeenCalledWith("Meiryo");
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(trigger().textContent).toBe("メイリオ");
  });

  it("矢印キーで選ぶ候補を動かす", () => {
    trigger().click();
    key("ArrowDown");
    key("ArrowDown");
    expect(search().getAttribute("aria-activedescendant")).toBe(options()[2].id);
    key("ArrowUp");
    key("Enter");
    expect(onChange).toHaveBeenCalledWith("Hiragino Sans");
  });

  it("一覧にない名前も指定できる", () => {
    trigger().click();
    search().value = "My Font";
    search().dispatchEvent(new Event("input"));
    const last = options().at(-1)!;
    expect(last.textContent).toContain("「My Font」を指定する");
    last.click();
    expect(onChange).toHaveBeenCalledWith("My Font");
  });

  it("「既定のフォント」で元に戻せる", () => {
    value = "Meiryo";
    trigger().click();
    options()[0].click();
    expect(onChange).toHaveBeenCalledWith("");
  });

  it("Esc で閉じ、設定のダイアログは閉じない", () => {
    trigger().click();
    const e = key("Escape");
    expect(e.defaultPrevented).toBe(true);
    expect(picker.isOpen).toBe(false);
    expect(document.activeElement).toBe(trigger());
  });

  it("ほかの選択を開くと、開いていたものは閉じる", () => {
    const other = new FontPicker(catalog, "ログ", () => "", () => {});
    document.body.append(other.root);
    trigger().click();
    other.root.querySelector<HTMLButtonElement>(".fp-trigger")!.click();
    expect(picker.isOpen).toBe(false);
    expect(other.isOpen).toBe(true);
  });

  it("外をクリックすると閉じる", () => {
    trigger().click();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(picker.isOpen).toBe(false);
  });

  it("親の dialog が閉じたら一覧も閉じる", () => {
    const dialog = document.createElement("dialog");
    dialog.append(picker.root);
    document.body.append(dialog);
    trigger().click();
    expect(picker.isOpen).toBe(true);
    dialog.dispatchEvent(new Event("close"));
    expect(picker.isOpen).toBe(false);
  });
});
