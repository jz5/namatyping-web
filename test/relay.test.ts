/**
 * 中継（worker/index.ts）がほかのサイトのページからの呼び出しを断るか
 */
import { describe, expect, it } from "vitest";
import { fromOtherSite } from "../worker/index";

const url = new URL("https://namatyping.pronama.jp/play/api/mpn");
const req = (headers: Record<string, string>) => new Request(url, { headers });

describe("中継の呼び出し元", () => {
  it("同じサイトのページと、ヘッダーのない呼び出しは通す", () => {
    expect(fromOtherSite(req({ "Sec-Fetch-Site": "same-origin" }), url)).toBe(false);
    expect(fromOtherSite(req({ "Sec-Fetch-Site": "same-origin", Origin: "https://namatyping.pronama.jp" }), url)).toBe(false);
    expect(fromOtherSite(req({ "Sec-Fetch-Site": "none" }), url)).toBe(false);
    expect(fromOtherSite(req({}), url)).toBe(false);
  });

  it("ほかのサイトのページからは断る", () => {
    expect(fromOtherSite(req({ "Sec-Fetch-Site": "cross-site" }), url)).toBe(true);
    expect(fromOtherSite(req({ "Sec-Fetch-Site": "same-site" }), url)).toBe(true);
    expect(fromOtherSite(req({ Origin: "https://example.com" }), url)).toBe(true);
  });
});
