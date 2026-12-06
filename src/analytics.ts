/**
 * アクセス解析（Web 版で追加）
 *
 * Cloudflare Web Analytics で、ページを開いた数・参照元・国・端末・表示の速さを数える。
 * Cookie は使わず、利用者を見分けて追いかけることもしない。
 * 番組のコメント・打った言葉・名前・曲名は送らない（ページの URL などだけを送る）。
 *
 * 本番のホストで開いたときだけ読み込む。手元の開発サーバーや、別の場所に置いたこのリポジトリのコピーからは送らない。
 * 配信用ウィンドウ（screen.html）には入れない。アドレス欄に配信者の入れた文字が入るため。
 */

/** 計測する本番のホスト */
export const ANALYTICS_HOST = "namatyping.pronama.jp";
/** Cloudflare Web Analytics のサイトのトークン（ページに書かれて配られる値で、秘密ではない） */
const TOKEN = "d4f05ba85f9d4e7584df259b269e60a2";
const BEACON = "https://static.cloudflareinsights.com/beacon.min.js";

/** 計測用のスクリプトの要素を作る。本番のホストでなければ null */
export function analyticsScript(doc: Document, hostname: string, token = TOKEN): HTMLScriptElement | null {
  if (hostname !== ANALYTICS_HOST || !token) return null;
  const script = doc.createElement("script");
  // Cloudflare の配るスニペットと同じく module で読む（module は読み込みを待たせない）
  script.type = "module";
  script.src = BEACON;
  // spa: false … URL の # や書き換えは数えず、ページを開いた数だけを数える
  script.dataset.cfBeacon = JSON.stringify({ token, spa: false });
  return script;
}

export function startAnalytics(): void {
  const script = analyticsScript(document, location.hostname);
  if (script) document.head.append(script);
}
