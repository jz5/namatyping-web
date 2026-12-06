/**
 * QR コード（src/qr.ts）
 * 読み取れるかはブラウザ（BarcodeDetector）で確かめた。ここでは形を確かめる。
 */
import { describe, expect, it } from "vitest";
import { qrPath } from "../src/qr";

describe("QR コード", () => {
  const url = "https://namatyping.pronama.jp/play/r/Abcdefghij";

  it("マス目の数は 21 + 4n（型番）に余白を足したもの", () => {
    const { size } = qrPath(url, 2);
    expect((size - 4 - 21) % 4).toBe(0);
  });

  it("同じ文字列からは同じ模様を作る", () => {
    expect(qrPath(url).path).toBe(qrPath(url).path);
    expect(qrPath(url).path).not.toBe(qrPath(url + "x").path);
  });

  it("左上の位置合わせの模様（7×7 の外枠）がある", () => {
    const { path } = qrPath(url, 0);
    for (let i = 0; i < 7; i++) {
      expect(path).toContain(`M${i} 0h1v1h-1z`);
      expect(path).toContain(`M0 ${i}h1v1h-1z`);
    }
  });
});
