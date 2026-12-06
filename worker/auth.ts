/**
 * Web 版のニコニコ OAuth（Worker が認可サーバーの役目をする）
 *
 * コールバック URL はデスクトップ版と同じ https://namatyping.pronama.jp/oauth を使い、state で振り分ける。
 *   - state が "w" で始まる … Web 版。ここでトークンを発行して Cookie に入れ、/play/ に戻す
 *   - それ以外（GUID）      … デスクトップ版。Xserver の認可サーバーにそのまま渡す
 * GUID は 0-9・a-f と "-" だけなので、"w" で始まることはない。
 *
 * トークンは暗号化した HttpOnly Cookie に入れ、ブラウザの JavaScript からは読めないようにする。
 * Cookie の暗号鍵はクライアントシークレットから導出する（シークレットを変えるとログインし直しになる）。
 */

export interface Env {
  NICO_CLIENT_ID: string;
  NICO_CLIENT_SECRET?: string;
}

export interface Session {
  accessToken: string;
  refreshToken: string;
  userId: string;
  /** UNIX ミリ秒 */
  expiresAt: number;
}

const ORIGIN = "https://namatyping.pronama.jp";
const REDIRECT_URI = `${ORIGIN}/oauth`;
const SCOPE = "offline_access user.authorities.relives.watch.interact openid";
const TOKEN_URL = "https://oauth.nicovideo.jp/oauth2/token";

const FLOW_COOKIE = "nt_oauth"; // state と PKCE の code_verifier（ログイン中の 10 分だけ）
const SESSION_COOKIE = "nt_session";
const SESSION_MAX_AGE = 60 * 60 * 24 * 90; // 90 日（リフレッシュトークンの有効期間に合わせて調整してよい）
const REFRESH_MARGIN_MS = 60_000;

/** GET /play/login … ニコニコの認可ページへ転送する */
export async function login(env: Env): Promise<Response> {
  const state = `w${randomString(24)}`;
  const verifier = randomString(48);
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));

  const q = new URLSearchParams({
    response_type: "code",
    client_id: env.NICO_CLIENT_ID,
    scope: SCOPE,
    redirect_uri: REDIRECT_URI,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return new Response(null, {
    status: 302,
    headers: {
      // URLSearchParams は空白を + にするが、デスクトップ版の URL と同じ %20 にそろえる
      Location: `https://oauth.nicovideo.jp/oauth2/authorize?${q.toString().replace(/\+/g, "%20")}`,
      "Set-Cookie": cookie(FLOW_COOKIE, `${state}.${verifier}`, { path: "/oauth", maxAge: 600 }),
    },
  });
}

/** GET /oauth … state を見て振り分ける */
export async function callback(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const state = url.searchParams.get("state") ?? "";

  if (!state.startsWith("w")) {
    // デスクトップ版：Xserver の認可サーバーへそのまま渡す（ルートの Worker からの fetch はオリジンに届く）
    if (url.host !== new URL(ORIGIN).host) return new Response("Not Found", { status: 404 });
    return fetch(request);
  }

  const clear = cookie(FLOW_COOKIE, "", { path: "/oauth", maxAge: 0 });
  const [savedState, verifier] = (getCookie(request, FLOW_COOKIE) ?? "").split(".");
  const code = url.searchParams.get("code");
  if (!code || !verifier || savedState !== state) {
    return redirectToPlay("login_failed", [clear]);
  }

  const token = await requestToken(env, {
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: verifier,
  });
  const userId = token?.id_token ? subjectOf(token.id_token) : null;
  if (!token?.access_token || !token.refresh_token || !userId) {
    return redirectToPlay("login_failed", [clear]);
  }

  const session: Session = {
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    userId,
    expiresAt: Date.now() + expiresSeconds(token.expires_in) * 1000,
  };
  return redirectToPlay(null, [clear, await sessionCookie(env, session)]);
}

/** POST /play/logout */
export function logout(): Response {
  return new Response(null, {
    status: 204,
    headers: { "Set-Cookie": cookie(SESSION_COOKIE, "", { path: "/play", maxAge: 0 }) },
  });
}

/** Cookie からセッションを読む。改ざん・鍵の変更で読めなければ null */
export async function readSession(request: Request, env: Env): Promise<Session | null> {
  const v = getCookie(request, SESSION_COOKIE);
  if (!v || !env.NICO_CLIENT_SECRET) return null;
  try {
    const raw = fromBase64url(v);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: raw.slice(0, 12) },
      await sessionKey(env),
      raw.slice(12),
    );
    return JSON.parse(new TextDecoder().decode(plain)) as Session;
  } catch {
    return null;
  }
}

/**
 * 有効なアクセストークンを持つセッションを返す。期限が近い（または force）なら更新する。
 * 更新したら setCookie に新しい Cookie を入れて返すので、呼び出し側でレスポンスに付ける。
 */
export async function freshSession(
  session: Session,
  env: Env,
  force = false,
): Promise<{ session: Session; setCookie?: string } | null> {
  if (!force && session.expiresAt - REFRESH_MARGIN_MS > Date.now()) return { session };

  const token = await requestToken(env, { grant_type: "refresh_token", refresh_token: session.refreshToken });
  if (!token?.access_token) return null;
  const next: Session = {
    ...session,
    accessToken: token.access_token,
    refreshToken: token.refresh_token || session.refreshToken,
    expiresAt: Date.now() + expiresSeconds(token.expires_in) * 1000,
  };
  return { session: next, setCookie: await sessionCookie(env, next) };
}

function expiresSeconds(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 3600;
}

export function clearSessionCookie(): string {
  return cookie(SESSION_COOKIE, "", { path: "/play", maxAge: 0 });
}

// ---- 内部 ----

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  id_token?: string;
}

async function requestToken(env: Env, params: Record<string, string>): Promise<TokenResponse | null> {
  if (!env.NICO_CLIENT_SECRET) throw new Error("NICO_CLIENT_SECRET が設定されていません");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "NamaTyping" },
    body: new URLSearchParams({ ...params, client_id: env.NICO_CLIENT_ID, client_secret: env.NICO_CLIENT_SECRET }),
  });
  if (!res.ok) {
    console.log("token endpoint", res.status, (await res.text()).slice(0, 200));
    return null;
  }
  return res.json();
}

/**
 * ID トークンから sub（ニコニコのユーザー ID）を取り出す。
 * トークンエンドポイントから TLS で直接受け取ったものなので、署名の検証は省く（OpenID Connect Core 3.1.3.7）。
 */
function subjectOf(idToken: string): string | null {
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64url(idToken.split(".")[1])));
    return typeof payload.sub === "string" && /^\d+$/.test(payload.sub) ? payload.sub : null;
  } catch {
    return null;
  }
}

async function sessionCookie(env: Env, s: Session): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sessionKey(env), new TextEncoder().encode(JSON.stringify(s))),
  );
  const raw = new Uint8Array(iv.length + enc.length);
  raw.set(iv);
  raw.set(enc, iv.length);
  return cookie(SESSION_COOKIE, base64url(raw), { path: "/play", maxAge: SESSION_MAX_AGE });
}

async function sessionKey(env: Env): Promise<CryptoKey> {
  const ikm = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.NICO_CLIENT_SECRET), "HKDF", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode("namatyping-web"), info: new TextEncoder().encode("session") },
    ikm,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function redirectToPlay(error: string | null, cookies: string[]): Response {
  const headers = new Headers({ Location: error ? `/play/?error=${error}` : "/play/" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}

function cookie(name: string, value: string, o: { path: string; maxAge: number }): string {
  return `${name}=${value}; Path=${o.path}; Max-Age=${o.maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

function getCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

function randomString(bytes: number): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

function base64url(b: Uint8Array): string {
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
