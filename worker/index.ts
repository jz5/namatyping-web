/**
 * ニコ生タイピング Web 版の Worker
 *
 * namatyping.pronama.jp のうち、ルートで指定した /play* と /oauth* だけがここに来る。
 * 静的ファイル（/play/ の画面）は Cloudflare の静的アセットが先に返すので、ここに来るのはそれ以外。
 *
 *   GET  /oauth                     … OAuth のコールバック。state で Web 版とデスクトップ版を振り分ける
 *   GET  /play/login                … ニコニコの認可ページへ
 *   POST /play/logout
 *   GET  /play/api/me               … ログイン状態
 *   GET  /play/api/program?id=      … 視聴ページから番組情報（lv ID など）を取り出す
 *   GET  /play/api/wsendpoint?programId=  … OAuth API で番組の WebSocket URL を取る
 *   GET  /play/api/mpn?url=         … NDGR メッセージサーバー（mpn.live.nicovideo.jp）の素通し
 *   /play/api/results・/play/r/<ID> … 採点結果の公開（results.ts）
 *
 * 番組の WebSocket はブラウザから直接つなぐ（Origin で拒否されないことを確認済み）。
 * 中継（/play/api/program・wsendpoint・mpn）は、ほかのサイトのページから呼ばれたものを断る（fromOtherSite）。
 * コメントの受信・protobuf の解釈はブラウザ側で行い、ここでは中身に触れずに素通しする。
 */
import { callback, clearSessionCookie, freshSession, login, logout, readSession, type Env } from "./auth";
import * as results from "./results";

const PROGRAM_ID = /^(lv|ch|co|user\/)\d+$/;
const MPN_HOST = "mpn.live.nicovideo.jp";
const MPN_PATHS = ["/api/view/", "/data/segment/", "/data/backward/", "/data/snapshot/"];
const RELAY_ROUTES = new Set(["GET /play/api/program", "GET /play/api/wsendpoint", "GET /play/api/mpn"]);

/**
 * ほかのサイトのページから呼ばれたか。ブラウザが付ける Sec-Fetch-Site と Origin で見分ける。
 * 応答は CORS で読めないが、ほかのサイトが訪問者のブラウザに中継を使わせる（無料枠を使い切らせる）のを防ぐ。
 * どちらのヘッダーもない呼び出し（古いブラウザ、ブラウザ以外）は通す。ブラウザ以外からの悪用はこれでは防げない
 */
export function fromOtherSite(request: Request, url: URL): boolean {
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin" && site !== "none") return true;
  const origin = request.headers.get("Origin");
  return !!origin && origin !== url.origin;
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    const route = `${request.method} ${url.pathname}`;

    // 配信用ウィンドウのアドレス欄に文字を出すためのパス（/play/screen/〈文字〉）。読み込み直したときも同じページを返す
    if (request.method === "GET" && url.pathname.startsWith("/play/screen/")) return env.ASSETS.fetch(new URL("/play/screen", url));

    // 採点結果の公開
    // デモの見本のページ。結果はブラウザの中にあり、サーバーには読みに来ない（src/demo.ts）
    if ((request.method === "GET" || request.method === "HEAD") && url.pathname === "/play/r/demo") return results.page(request, env);
    const pageMatch = /^\/play\/r\/([^/]+)$/.exec(url.pathname);
    if (pageMatch) {
      if (!results.RESULT_ID.test(pageMatch[1])) return text(404, "Not Found");
      if (request.method === "GET" || request.method === "HEAD") return results.page(request, env, pageMatch[1]);
      return text(405, "Method Not Allowed");
    }
    if (route === "POST /play/api/results") return results.publish(request, env);
    const broadcastMatch = /^\/play\/api\/results\/([^/]+)\/broadcast$/.exec(url.pathname);
    if (broadcastMatch) {
      if (!results.RESULT_ID.test(broadcastMatch[1])) return text(404, "Not Found");
      if (request.method === "GET" || request.method === "HEAD") return results.broadcastRanking(request, broadcastMatch[1], env, ctx);
      return text(405, "Method Not Allowed");
    }
    const apiResultsMatch = /^\/play\/api\/results\/([^/]+)$/.exec(url.pathname);
    if (apiResultsMatch) {
      if (!results.RESULT_ID.test(apiResultsMatch[1])) return text(404, "Not Found");
      if (request.method === "GET") return results.get(apiResultsMatch[1], env);
      if (request.method === "DELETE") return results.remove(request, apiResultsMatch[1], env);
      return text(405, "Method Not Allowed");
    }

    if (RELAY_ROUTES.has(route) && fromOtherSite(request, url)) return text(403, "forbidden origin");

    switch (route) {
      case "GET /oauth":
        return callback(request, env);
      case "GET /play":
        return Response.redirect(`${url.origin}/play/`, 301);
      case "GET /play/login":
        return login(env);
      case "POST /play/logout":
        if (request.headers.get("Origin") !== url.origin) return text(403, "forbidden origin");
        return logout();
      case "GET /play/api/me":
        return me(request, env);
      case "GET /play/api/program":
        return program(url.searchParams.get("id") ?? "");
      case "GET /play/api/wsendpoint":
        return wsendpoint(request, env, url.searchParams.get("programId") ?? "");
      case "GET /play/api/mpn":
        return mpn(url.searchParams.get("url") ?? "", request.signal);
      default:
        return text(404, "Not Found");
    }
  },
} satisfies ExportedHandler<results.ResultsEnv>;

async function me(request: Request, env: Env): Promise<Response> {
  const s = await readSession(request, env);
  return Response.json({ loggedIn: !!s, userId: s?.userId ?? null }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * 視聴ページの embedded-data から番組情報を取り出す。
 * 番組の接続先（WebSocket の URL）はここでは返さない。OAuth の API（wsendpoint）で取る。
 */
async function program(id: string): Promise<Response> {
  if (!PROGRAM_ID.test(id)) return text(400, "invalid id");

  const res = await fetch(`https://live.nicovideo.jp/watch/${id}`, {
    headers: { "User-Agent": "NamaTyping" },
  });
  if (!res.ok) return text(502, `watch page: HTTP ${res.status}`);

  let props: string | null = null;
  await new HTMLRewriter()
    .on("script#embedded-data", {
      element(e) {
        props = e.getAttribute("data-props");
      },
    })
    .transform(res)
    .arrayBuffer();
  if (!props) return text(502, "embedded-data not found");

  // HTMLRewriter の getAttribute は実体参照をデコードしないので自前で戻す
  let data: { program?: { nicoliveProgramId?: string; title?: string; status?: string; supplier?: { programProviderId?: unknown } } };
  try {
    data = JSON.parse(decodeEntities(props));
  } catch {
    return text(502, "invalid embedded-data");
  }
  return Response.json(
    {
      programId: data.program?.nicoliveProgramId,
      title: data.program?.title,
      status: data.program?.status,
      // ユーザー番組の放送者 ID（放送者のコメントを見分けるのに使う）
      broadcasterId: String(data.program?.supplier?.programProviderId ?? ""),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/** OAuth API で番組の WebSocket URL を取る。401 ならトークンを更新して 1 回だけ取り直す */
async function wsendpoint(request: Request, env: Env, programId: string): Promise<Response> {
  if (!/^lv\d+$/.test(programId)) return text(400, "invalid programId");
  const stored = await readSession(request, env);
  if (!stored) return text(401, "not logged in");

  let setCookie: string | undefined;
  let session = stored;
  for (let attempt = 0; attempt < 2; attempt++) {
    const fresh = await freshSession(session, env, attempt > 0);
    if (!fresh) {
      return new Response("session expired", { status: 401, headers: { "Set-Cookie": clearSessionCookie() } });
    }
    session = fresh.session;
    setCookie = fresh.setCookie ?? setCookie;

    const q = new URLSearchParams({ nicoliveProgramId: programId, userId: session.userId });
    const res = await fetch(`https://api.live2.nicovideo.jp/api/v1/wsendpoint?${q}`, {
      headers: { Authorization: `Bearer ${session.accessToken}`, "User-Agent": "NamaTyping" },
    });
    if (res.status === 401 && attempt === 0) continue;

    const headers = new Headers({
      "Content-Type": "application/json",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    });
    if (setCookie) headers.set("Set-Cookie", setCookie);
    // 401 は本文が空で返るので、ステータスだけ伝える
    return new Response(res.status === 401 ? "" : res.body, { status: res.status, headers });
  }
  return text(401, "unauthorized");
}

/** NDGR メッセージサーバーへの素通し。本文は JavaScript を通さずにそのまま流す。 */
async function mpn(target: string, signal: AbortSignal): Promise<Response> {
  let u: URL;
  try {
    u = new URL(target);
  } catch {
    return text(400, "invalid url");
  }
  if (u.protocol !== "https:" || u.host !== MPN_HOST || !MPN_PATHS.some((p) => u.pathname.startsWith(p))) {
    return text(403, "forbidden url");
  }

  const upstream = await fetch(u, { headers: { "User-Agent": "NamaTyping" }, signal });
  // このサイトと同じオリジンで外部の内容を返すので、ページとして解釈されないように型を固定する
  // （上流の Content-Type はコピーしない）
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "attachment",
      "Content-Security-Policy": "sandbox",
      "Cache-Control": "no-store",
    },
  });
}

function text(status: number, body: string): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

function decodeEntities(s: string): string {
  return s.replace(/&(quot|amp|lt|gt|#39|#x27|#(\d+)|#x([0-9a-f]+));/gi, (m, name: string, dec?: string, hex?: string) => {
    if (dec || hex) {
      const cp = dec ? Number(dec) : parseInt(hex!, 16);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    return ({ quot: '"', amp: "&", lt: "<", gt: ">", "#39": "'", "#x27": "'" } as Record<string, string>)[name.toLowerCase()] ?? m;
  });
}
