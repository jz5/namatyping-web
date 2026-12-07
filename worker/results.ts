/**
 * 採点結果の公開（Web 版で追加）
 *
 * 配信者が曲の終了後に採点結果を公開すると、参加者が見られるページ（/play/r/<ID>）ができる。
 * 結果は KV に保存し、30 日で消える。公開できるのはニコニコにログインしている人だけ。
 * 公開する内容は名前（参加者がコメントで付けたもの）と得点・判定の履歴だけで、ユーザー ID は含めない。
 * 公開した配信者のユーザー ID も、そのままでは保存しない（userKey で鍵付きのハッシュにする）。
 * 参加者のコメントも含めない。Great になったコメントを並べると歌詞になり、歌詞をこのサーバーで公開することになるため。
 * 代わりに、歌詞の何行目・何語目か（0 から数える）と、その行の時間を持つ。
 *
 *   POST   /play/api/results        … 公開する（ログインが必要）
 *   GET    /play/api/results/<ID>   … 公開した結果
 *   GET    /play/api/results/<ID>/broadcast … 同じ放送で公開した曲の名前と点数（合計ランキング用）
 *   DELETE /play/api/results/<ID>   … 公開をやめる（公開した本人だけ）
 *   GET    /play/r/<ID>             … 結果のページ（静的ファイル results.html を返す）
 *
 * 配信者は 1 つの放送で何曲も遊び、1 曲ずつ公開する。同じ放送で公開した結果は、結果のページから互いに行き来できる。
 * そのため、公開するときに番組 ID（lv…）を受け取り、配信者と番組から「放送のキー」（鍵付きのハッシュ）を作って、
 * 放送ごとの一覧（KV の broadcast:<キー>）に足す。番組 ID そのものは保存しない（結果のページから放送をたどれないように）。
 */
import { readSession, type Env } from "./auth";

export interface ResultsEnv extends Env {
  RESULTS: KVNamespace;
  ASSETS: Fetcher;
}

/** 公開した結果（参加者が見るデータ） */
export interface PublishedResults {
  title: string;
  playedAt: string;
  ranking: {
    /** 放送の合計ランキングで同じ名前の別の人を分ける仮 ID（配信者のブラウザで作る。src/participantId.ts）。公開ページには出さない */
    pid?: string;
    rank: number | null;
    name: string;
    score: number;
    previousRank: number | null;
    totalScore: number;
    results: Verdict[];
  }[];
}

/** 判定 1 つ。line / word は、Great・Good は当たった単語、Skip は飛ばした最初の単語、None は次に打つはずだった単語 */
export interface Verdict {
  no: number | null;
  rating: string;
  line: number | null;
  word: number | null;
  /** Skip で飛ばした単語の数 */
  count: number | null;
  /** その行が出る曲の中の時間（秒） */
  time: number | null;
}

interface Stored {
  /** 公開した配信者（userKey で作ったもの。2026 年 12 月の変更より前に公開したものはユーザー ID のまま） */
  owner: string;
  createdAt: string;
  expiresAt: string;
  data: PublishedResults;
  /** 放送のキー（番組に接続して公開したときだけ） */
  broadcast?: string;
}

/** 同じ放送で公開した結果の一覧（KV の broadcast:<キー>） */
interface BroadcastIndex {
  items: { id: string; title: string; playedAt: string; expiresAt: string }[];
}

/** 放送の中の曲として、ページに出す項目 */
export interface BroadcastSong {
  id: string;
  title: string;
  playedAt: string;
}

const PROGRAM_ID = /^lv\d{1,15}$/;
/** 1 つの放送の一覧に入れる曲の数の上限（1 日に公開できる回数より多く） */
const MAX_BROADCAST_SONGS = 100;

const TTL_SECONDS = 60 * 60 * 24 * 30;
const MAX_BYTES = 512 * 1024;
const MAX_USERS = 1000;
const MAX_RESULTS_PER_USER = 1000;
/** 1 人が 1 日に公開できる回数 */
const DAILY_LIMIT = 50;
const RATINGS = new Set(["None", "Great", "Good", "Skip"]);
export const RESULT_ID = /^[A-Za-z0-9]{10}$/;

export async function publish(request: Request, env: ResultsEnv): Promise<Response> {
  const url = new URL(request.url);
  // 他のサイトからの送信を断る（Cookie を使うため）
  if (request.headers.get("Origin") !== url.origin) return error(403, "送信元が正しくありません");
  const session = await readSession(request, env);
  if (!session) return error(401, "公開するには、ニコニコにログインしてください");

  const body = await request.text();
  if (new TextEncoder().encode(body).length > MAX_BYTES) return error(413, "採点結果が大きすぎます");
  let data: PublishedResults;
  let program: string | null;
  try {
    const raw: unknown = JSON.parse(body);
    data = sanitize(raw);
    // 番組 ID は、同じ放送の結果をまとめるためだけに使い、そのままは保存しない
    const p = obj(raw).program;
    program = typeof p === "string" && PROGRAM_ID.test(p) ? p : null;
  } catch (e) {
    return error(400, e instanceof Error ? e.message : "採点結果の形式が正しくありません");
  }

  const owner = await userKey(env, session.userId);
  const day = new Date().toISOString().slice(0, 10);
  const rateKey = `rate:${owner}:${day}`;
  const count = Number((await env.RESULTS.get(rateKey)) ?? 0);
  if (count >= DAILY_LIMIT) return error(429, `公開できるのは 1 日 ${DAILY_LIMIT} 回までです`);
  await env.RESULTS.put(rateKey, String(count + 1), { expirationTtl: 60 * 60 * 48 });

  const id = randomId();
  const now = new Date();
  const broadcast = program ? await broadcastKey(env, session.userId, program) : undefined;
  const stored: Stored = {
    owner,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + TTL_SECONDS * 1000).toISOString(),
    data,
    ...(broadcast ? { broadcast } : {}),
  };
  await env.RESULTS.put(`results:${id}`, JSON.stringify(stored), { expirationTtl: TTL_SECONDS });
  if (broadcast) {
    // 結果はもう保存した。一覧に足せなくても公開はできている（ほかの曲へのリンクが出ないだけ）ので、失敗にはしない。
    // 失敗にすると、配信者がもう一度押して、同じ曲を二重に公開してしまう
    await updateBroadcast(env, broadcast, (items) =>
      [...items, { id, title: data.title, playedAt: data.playedAt, expiresAt: stored.expiresAt }].slice(-MAX_BROADCAST_SONGS),
    ).catch((e) => console.error("放送の一覧に足せませんでした", e));
  }
  return Response.json(
    { id, url: `${url.origin}/play/r/${id}`, expiresAt: stored.expiresAt },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}

function withoutPid<T extends { pid?: string }>(r: T): Omit<T, "pid"> {
  const copy = { ...r };
  delete copy.pid;
  return copy;
}

export async function get(id: string, env: ResultsEnv): Promise<Response> {
  const stored = await env.RESULTS.get<Stored>(`results:${id}`, "json");
  if (!stored) return error(404, "採点結果が見つかりません（公開をやめたか、期限が過ぎました）");
  // 同じ放送で公開した曲（自分を含む。プレイした順）。放送がわからなければ自分だけ
  let songs: BroadcastSong[] = [{ id, title: stored.data.title, playedAt: stored.data.playedAt }];
  if (stored.broadcast) {
    const index = await env.RESULTS.get<BroadcastIndex>(`broadcast:${stored.broadcast}`, "json").catch(() => null);
    const items = liveItems(index?.items ?? []);
    if (items.some((s) => s.id === id)) songs = items.map(({ id, title, playedAt }) => ({ id, title, playedAt }));
  }
  return Response.json(
    // 仮 ID は合計ランキング（broadcastRanking）だけで使い、結果のページには返さない
    { ...stored.data, ranking: stored.data.ranking.map(withoutPid), createdAt: stored.createdAt, expiresAt: stored.expiresAt, broadcast: songs },
    { headers: { "Cache-Control": "public, max-age=60" } },
  );
}

/** 名前を付けていない参加者の名前（src/core/game.ts の Player.name と同じ。src/broadcastRanking.ts にも同じ値がある） */
const ANONYMOUS_NAME = "名無し";
/** 仮 ID の形（src/participantId.ts の PARTICIPANT_ID_PATTERN と同じ） */
const PARTICIPANT_ID = /^[0-9a-f]{16}$/;
/** 放送の合計ランキングの応答をキャッシュする秒数（見る人どうしで共有する） */
const BROADCAST_RANKING_MAX_AGE = 60;

/** 合計ランキング用に返す、1 曲ぶんの名前と点数 */
export interface BroadcastSongRanking {
  id: string;
  title: string;
  playedAt: string;
  ranking: { name: string; score: number; pid?: string }[];
}

/**
 * 同じ放送で公開した曲（自分を含む。プレイした順）の、名前と点数だけを返す。結果のページの「この放送の合計ランキング」に使う。
 * ブラウザが曲の数だけ結果を丸ごと読まなくて済むよう、KV はここでまとめて読み、Cache API で 60 秒ほど共有する。
 * 返すのは公開ページにもともと出ている名前・点数・曲名・日時と、同じ名前の別の人を分ける仮 ID だけ（判定の履歴やユーザー ID は返さない）。
 * 「名無し」と空の名前は、別の人を 1 人にまとめてしまうので返さない。
 * 読めなかった曲（取り消したのに一覧に残っていたものなど）は missing に数を入れる。
 */
export async function broadcastRanking(
  request: Request,
  id: string,
  env: ResultsEnv,
  ctx?: Pick<ExecutionContext, "waitUntil">,
  cache: Cache | undefined = (globalThis as { caches?: CacheStorage & { default?: Cache } }).caches?.default,
): Promise<Response> {
  const head = request.method === "HEAD";
  // クエリを変えてキャッシュを外されないよう、キーは ID だけで決める
  const key = new Request(`${new URL(request.url).origin}/play/api/results/${id}/broadcast`);
  const hit = await cache?.match(key).catch(() => undefined);
  if (hit) return head ? new Response(null, { status: hit.status, headers: hit.headers }) : hit;

  const stored = await env.RESULTS.get<Stored>(`results:${id}`, "json");
  if (!stored) return error(404, "採点結果が見つかりません（公開をやめたか、期限が過ぎました）");
  // 読み取りに失敗した（一時的な）ときは、欠けた結果をキャッシュしない
  let failed = false;
  let items: { id: string }[] = [{ id }];
  if (stored.broadcast) {
    const index = await env.RESULTS.get<BroadcastIndex>(`broadcast:${stored.broadcast}`, "json").catch(() => {
      failed = true;
      return null;
    });
    const live = liveItems(index?.items ?? []);
    if (live.some((s) => s.id === id)) items = live;
  }
  // KV の一括取得（1 回で最大 100 キー）を使い、曲が多くても Workers のサブリクエスト上限（無料枠 50）を超えないようにする
  const KV_BULK_LIMIT = 100;
  const otherKeys = items.filter((s) => s.id !== id).map((s) => `results:${s.id}`);
  const fetched = new Map<string, Stored | null>();
  for (let i = 0; i < otherKeys.length; i += KV_BULK_LIMIT) {
    const chunk = otherKeys.slice(i, i + KV_BULK_LIMIT);
    const batch = await env.RESULTS.get<Stored>(chunk, "json").catch(() => {
      failed = true;
      return null;
    });
    if (batch) for (const [k, v] of batch) fetched.set(k, v);
  }
  const songs: BroadcastSongRanking[] = [];
  for (const s of items) {
    const st = s.id === id ? stored : (fetched.get(`results:${s.id}`) ?? null);
    if (!st) continue;
    songs.push({
      id: s.id,
      title: st.data.title,
      playedAt: st.data.playedAt,
      ranking: st.data.ranking.filter((r) => isNamed(r.name)).map((r) => ({ name: r.name, score: r.score, ...(r.pid ? { pid: r.pid } : {}) })),
    });
  }
  const res = Response.json(
    { songs, missing: items.length - songs.length },
    { headers: { "Cache-Control": `public, max-age=${BROADCAST_RANKING_MAX_AGE}` } },
  );
  if (cache && !failed) {
    const put = cache.put(key, res.clone()).catch((e) => console.error("合計ランキングをキャッシュできませんでした", e));
    if (ctx) ctx.waitUntil(put);
    else await put;
  }
  return head ? new Response(null, { status: res.status, headers: res.headers }) : res;
}

/** 合計に入れる名前か（「名無し」と空の名前は入れない） */
function isNamed(name: string): boolean {
  const n = name.trim();
  return n !== "" && n !== ANONYMOUS_NAME;
}

export async function remove(request: Request, id: string, env: ResultsEnv): Promise<Response> {
  const url = new URL(request.url);
  if (request.headers.get("Origin") !== url.origin) return error(403, "送信元が正しくありません");
  const session = await readSession(request, env);
  if (!session) return error(401, "ログインしてください");
  const stored = await env.RESULTS.get<Stored>(`results:${id}`, "json");
  if (!stored) return new Response(null, { status: 204 });
  // ユーザー ID のまま保存した古い結果（ハッシュにする前に公開したもの）も、本人なら取り消せる。
  // 古い結果は 2027 年 1 月上旬までに 30 日の期限で消えるので、そのあとは userKey の比較だけでよい
  const owner = await userKey(env, session.userId);
  if (stored.owner !== owner && stored.owner !== session.userId) return error(403, "公開した本人だけが取り消せます");
  await env.RESULTS.delete(`results:${id}`);
  // 一覧から外せなくても、取り消しはできている（一覧に残ったリンクは「見つかりません」になり、30 日で消える）
  if (stored.broadcast) {
    await updateBroadcast(env, stored.broadcast, (items) => items.filter((s) => s.id !== id)).catch((e) =>
      console.error("放送の一覧から外せませんでした", e),
    );
  }
  return new Response(null, { status: 204 });
}

/**
 * 放送の一覧を読み、change で変えて書き戻す。期限の過ぎた曲は外し、プレイした順に並べる。空になれば消す。
 *
 * 読んで書き戻すので、同じ放送の公開・取り消しが数秒のうちに重なると、片方の変更が消えることがある
 * （KV は書き込みの順を守らず、読み取りもしばらくキャッシュされる）。配信者が 1 曲ずつ手で公開する使い方では
 * まず重ならず、消えても結果そのものは残る（一覧に出ないだけ）ので、このままにしている。
 * 確実にするなら、放送ごとの Durable Object にする。
 */
async function updateBroadcast(env: ResultsEnv, key: string, change: (items: BroadcastIndex["items"]) => BroadcastIndex["items"]): Promise<void> {
  const name = `broadcast:${key}`;
  const index = await env.RESULTS.get<BroadcastIndex>(name, "json").catch(() => null);
  const items = liveItems(change(liveItems(index?.items ?? [])));
  if (items.length === 0) {
    await env.RESULTS.delete(name);
    return;
  }
  // 一覧は、いちばん新しい結果と同じだけ残す
  const last = Math.max(...items.map((s) => Date.parse(s.expiresAt)));
  const ttl = Math.max(60, Math.ceil((last - Date.now()) / 1000));
  await env.RESULTS.put(name, JSON.stringify({ items } satisfies BroadcastIndex), { expirationTtl: ttl });
}

function liveItems(items: BroadcastIndex["items"]): BroadcastIndex["items"] {
  const now = Date.now();
  return items.filter((s) => Date.parse(s.expiresAt) > now).sort((a, b) => (a.playedAt < b.playedAt ? -1 : a.playedAt > b.playedAt ? 1 : 0));
}

/**
 * 配信者のユーザー ID を、元に戻せない形にする（公開した結果の持ち主と、公開回数のカウントに使う）。
 * 比べるだけなので、ユーザー ID そのものは要らない。ニコニコのユーザー ID は数字なので、ただのハッシュでは
 * すべての番号を試すと元に戻せてしまう。そこで、サーバーだけが知る鍵で HMAC にする。
 * 鍵はクライアントシークレットから導出する（シークレットを変えると、公開済みの結果は取り消せなくなる。30 日で消える）。
 */
export function userKey(env: Env, userId: string): Promise<string> {
  return keyedHash(env, "user-id", userId);
}

/**
 * 放送のキー。同じ配信者が同じ番組で公開した結果をまとめるのに使う。
 * 番組 ID は誰でも見られるので、配信者のユーザー ID とあわせて鍵付きのハッシュにし、どちらも元に戻せないようにする
 */
export async function broadcastKey(env: Env, userId: string, programId: string): Promise<string> {
  return (await keyedHash(env, "broadcast", `${userId}:${programId}`)).slice(0, 32);
}

/** サーバーだけが知る鍵（クライアントシークレットから HKDF で導出。info で用途ごとに別の鍵）で HMAC-SHA256 にする */
async function keyedHash(env: Env, info: string, value: string): Promise<string> {
  if (!env.NICO_CLIENT_SECRET) throw new Error("NICO_CLIENT_SECRET が設定されていません");
  const text = new TextEncoder();
  const ikm = await crypto.subtle.importKey("raw", text.encode(env.NICO_CLIENT_SECRET), "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: text.encode("namatyping-web"), info: text.encode(info) },
    ikm,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, text.encode(value)));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * 結果のページ。中身は results.html がブラウザで /play/api/results/<ID> から読む。
 * X などのリンクのカード（JavaScript を動かさずに HTML のタグだけを読む）に曲名と 1 位を出すため、
 * id があれば、タイトルと og:title・og:description・og:url を書き換える。どれもこのページでもともと公開しているもの。
 */
export async function page(request: Request, env: ResultsEnv, id?: string): Promise<Response> {
  const res = await env.ASSETS.fetch(new Request(new URL("/play/results", request.url)));
  if (!id || !res.ok) return request.method === "HEAD" ? new Response(null, { status: res.status, headers: res.headers }) : res;
  const stored = await env.RESULTS.get<Stored>(`results:${id}`, "json").catch(() => null);
  const meta = pageMeta(stored?.data ?? null, request.url);
  // setAttribute は " しか直さないので、& は先に直す（名前に「&amp;」と書かれていても、そのまま出るように）
  const attr = (s: string) => s.replaceAll("&", "&amp;");
  const out = new HTMLRewriter()
    .on("title", { element: (e) => void e.setInnerContent(meta.title) })
    .on('meta[property="og:title"]', { element: (e) => void e.setAttribute("content", attr(meta.ogTitle)) })
    .on('meta[property="og:description"]', { element: (e) => void e.setAttribute("content", attr(meta.description)) })
    .on('meta[property="og:url"]', { element: (e) => void e.setAttribute("content", meta.url) })
    .transform(res);
  // 中身を書き換えたので、静的ファイルの ETag は付けない
  const headers = new Headers(out.headers);
  headers.delete("ETag");
  return new Response(request.method === "HEAD" ? null : out.body, { status: out.status, headers });
}

/** カードに名前を並べる 1 位の人数の上限。これより多い同率 1 位は、人数だけを出す（一部の名前だけを選ばない） */
const CARD_MAX_WINNERS = 3;

/**
 * 結果のページのタイトル・カードの見出しと説明・URL（URL のクエリは外す）
 *
 * カードの見出しは「曲名」と 1 位。同率 1 位は 3 人までなら全員の名前を、4 人以上なら人数だけを出す。
 * 同率の中の並び（合計点数・前回順位の順）は見る人にはわからないので、一部の名前だけを出すことはしない。
 * 1 位が 0 点（誰も当たっていない）なら、1 位は出さない。
 */
export function pageMeta(
  data: PublishedResults | null,
  requestUrl: string,
): { title: string; ogTitle: string; description: string; url: string } {
  const url = new URL(requestUrl);
  url.search = "";
  url.hash = "";
  const song = data?.title.trim();
  if (!data || !song) {
    const title = "採点結果 - ニコ生タイピング";
    return { title, ogTitle: title, description: DEFAULT_DESCRIPTION, url: url.href };
  }
  const label = `「${clip(song, 60)}」の採点結果`;
  const description = `参加 ${data.ranking.length} 人。${DEFAULT_DESCRIPTION}`;
  const winners = data.ranking.filter((r) => r.rank === 1 && r.score > 0);
  let ogTitle = label;
  if (winners.length > 0) {
    const score = winners[0].score;
    const top =
      winners.length <= CARD_MAX_WINNERS
        ? `${winners.map((w) => clip(w.name.trim() || "（名前なし）", 20)).join("、")}（${score} 点）`
        : `${score} 点（${winners.length} 人）`;
    ogTitle = `「${clip(song, 40)}」1 位：${top}`;
  }
  return { title: `${label} - ニコ生タイピング`, ogTitle, description, url: url.href };
}

/** results.html の説明と同じ文 */
const DEFAULT_DESCRIPTION = "ニコ生タイピングの採点結果。ランキングと、参加者ごとの判定の履歴を見られます。";

function clip(s: string, max: number): string {
  const chars = [...s];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : s;
}

/** 受け取った JSON から、決めた項目だけを取り出す（余計なものは保存しない） */
function sanitize(v: unknown): PublishedResults {
  const o = obj(v);
  const ranking = arr(o.ranking, MAX_USERS).map((u) => {
    const r = obj(u);
    const pid = typeof r.pid === "string" && PARTICIPANT_ID.test(r.pid) ? r.pid : undefined;
    return {
      ...(pid ? { pid } : {}),
      rank: intOrNull(r.rank),
      name: str(r.name, 100),
      score: int(r.score),
      previousRank: intOrNull(r.previousRank),
      totalScore: int(r.totalScore),
      results: arr(r.results, MAX_RESULTS_PER_USER).map((x) => {
        const e = obj(x);
        const rating = str(e.rating, 10);
        if (!RATINGS.has(rating)) throw new Error("判定の値が正しくありません");
        return {
          no: intOrNull(e.no),
          rating,
          line: intOrNull(e.line),
          word: intOrNull(e.word),
          count: intOrNull(e.count),
          time: secondsOrNull(e.time),
        };
      }),
    };
  });
  if (ranking.length === 0) throw new Error("ランキングが空です");
  const playedAt = str(o.playedAt, 40);
  const playedMs = Date.parse(playedAt);
  if (Number.isNaN(playedMs)) throw new Error("日時が正しくありません");
  return { title: str(o.title, 200), playedAt: new Date(playedMs).toISOString(), ranking };
}

function obj(v: unknown): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error("採点結果の形式が正しくありません");
  return v as Record<string, unknown>;
}
function arr(v: unknown, max: number): unknown[] {
  if (!Array.isArray(v) || v.length > max) throw new Error("採点結果の形式が正しくありません");
  return v;
}
function str(v: unknown, max: number): string {
  if (typeof v !== "string") throw new Error("採点結果の形式が正しくありません");
  const chars = [...v];
  return chars.length > max ? chars.slice(0, max).join("") : v;
}
function int(v: unknown): number {
  if (!Number.isSafeInteger(v)) throw new Error("数値が正しくありません");
  return v as number;
}
function intOrNull(v: unknown): number | null {
  return v === null || v === undefined ? null : int(v);
}
function secondsOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 24 * 60 * 60) throw new Error("時間が正しくありません");
  return Math.round(v * 10) / 10;
}

function randomId(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  // 62 で割った余りの偏りは小さいので気にしない（推測されにくければよい）
  return [...bytes].map((b) => chars[b % 62]).join("");
}

function error(status: number, message: string): Response {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}
