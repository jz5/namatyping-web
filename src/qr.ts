/**
 * QR コード（Web 版で追加）
 *
 * 公開した採点結果の URL を、配信用の画面に QR コードで出すのに使う。
 * 作るのは qrcode-generator（MIT）に任せ、ここでは SVG にする。
 */
import qrcode from "qrcode-generator";

/** QR コードの模様。size はマス目の数（まわりの余白を含む） */
export function qrPath(text: string, margin = 2): { size: number; path: string } {
  const qr = qrcode(0, "M"); // 型番は自動。誤り訂正は M（約 15%）
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const parts: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) parts.push(`M${c + margin} ${r + margin}h1v1h-1z`);
    }
  }
  return { size: n + margin * 2, path: parts.join("") };
}

/** 白地に黒の QR コードの SVG */
export function qrSvg(text: string, doc: Document = document): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const { size, path } = qrPath(text);
  const svg = doc.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `QR コード：${text}`);
  const bg = doc.createElementNS(NS, "rect");
  bg.setAttribute("width", String(size));
  bg.setAttribute("height", String(size));
  bg.setAttribute("fill", "#fff");
  const fg = doc.createElementNS(NS, "path");
  fg.setAttribute("d", path);
  fg.setAttribute("fill", "#000");
  svg.append(bg, fg);
  return svg;
}
