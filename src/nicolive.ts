/**
 * ニコ生のコメント受信（ブラウザ側）
 *
 * 1. Worker の api/program で番組の lv ID を得て、api/wsendpoint（OAuth）で WebSocket URL を得る
 * 2. 番組の WebSocket に直接つなぎ、startWatching → messageServer で viewUri を得る
 * 3. viewUri（NDGR メッセージサーバー）を Worker の api/mpn 経由でたどり、コメントを受け取る
 */
import { sizeDelimitedDecodeStream } from "@bufbuild/protobuf/wire";
import type { DescMessage, MessageShape } from "@bufbuild/protobuf";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { ProgramStatus_State } from "./gen/dwango/nicolive/chat/data/atoms_pb";
import {
  ChunkedEntrySchema,
  ChunkedMessageSchema,
  type ChunkedMessage,
} from "./gen/dwango/nicolive/chat/service/edge/payload_pb";

export interface ProgramInfo {
  programId: string;
  title: string;
  status: string;
  /** 放送者のユーザー ID（ユーザー番組のみ。チャンネル番組では空） */
  broadcasterId: string;
}

/** コメントの送り主の種類（Windows 版の ChatSource と同じ値） */
export enum CommentSource {
  General = 0,
  Broadcaster = 3,
  Operator = 6,
}

export interface Comment {
  id: string;
  at: Date | null;
  content: string;
  vpos: number;
  no: number;
  userId: string;
  name?: string;
  source: CommentSource;
}

export interface Stats {
  viewRequests: number;
  segments: number;
  retries: number;
  comments: number;
  duplicates: number;
}

export interface Callbacks {
  onComment(c: Comment): void;
  onLog(message: string): void;
  onStats(s: Stats): void;
  /** メッセージサーバーから受信できた／切れた */
  onConnectionChange?(connected: boolean): void;
  /** 一時的な切断から自動再接続を試みている（attempt は 1 から） */
  onReconnecting?(attempt: number, maxAttempts: number): void;
}

export interface ReconnectOptions {
  /** 再接続用の WebSocket URL を取り直す（wsendpoint の再取得） */
  getUrl: () => Promise<string>;
  /** 再接続を試みる最大回数（既定 5） */
  maxAttempts?: number;
  /** 最初の待ち時間（ミリ秒。既定 2000、指数バックオフで最大 30 秒） */
  baseDelayMs?: number;
}

/** 番組が終わった・権限がないなど、再接続しても回復しないエラーコード */
const TERMINAL_ERROR_CODES = new Set(["PROGRAM_ENDED", "PROGRAM_NOT_BEGUN", "NO_PERMISSION"]);
/** WebSocket の disconnect.reason のうち、再接続しないもの */
const TERMINAL_DISCONNECT_REASONS = new Set(["END_PROGRAM", "MIGRATED", "SERVICE_TEMPORARILY_UNAVAILABLE"]);

/** wsendpoint・WebSocket のエラー。code はニコ生のエラーコード（PROGRAM_NOT_BEGUN など） */
export class NicoliveError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

export async function fetchProgram(id: string): Promise<ProgramInfo> {
  const res = await fetch(`api/program?id=${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(`api/program: ${res.status} ${await res.text()}`);
  return res.json();
}

/** OAuth API（Worker の api/wsendpoint 経由）で番組の WebSocket URL を取る。トークンの更新は Worker がする */
export async function fetchWebSocketUrl(programId: string): Promise<string> {
  const res = await fetch(`api/wsendpoint?programId=${encodeURIComponent(programId)}`);
  if (res.status === 401) throw new Error("ログインの有効期限が切れました。ログインし直してください");
  const body = await res.json().catch(() => null);
  if (res.ok && body?.data?.url) return body.data.url;
  const code: string = body?.meta?.errorCode ?? "";
  throw new NicoliveError(`wsendpoint: HTTP ${res.status} ${code || (body?.meta?.errorMessage ?? "")}`.trim(), code);
}

export class CommentReceiver {
  private ws: WebSocket | null = null;
  private abort = new AbortController();
  /** view / segment のストリームだけを止める（再接続時に作り直す） */
  private viewAbort = new AbortController();
  private seenSegments = new Set<string>();
  private seenMessages = new Set<string>();
  private keepSeatTimer: number | undefined;
  private connected = false;
  private reconnectOpts: ReconnectOptions | null = null;
  private reconnecting = false;
  private programEnded = false;
  /** 放送者のユーザー ID。一致するコメントを放送者のコメントとして扱う */
  broadcasterId = "";
  readonly stats: Stats = { viewRequests: 0, segments: 0, retries: 0, comments: 0, duplicates: 0 };

  constructor(private readonly cb: Callbacks) {}

  async start(webSocketUrl: string, reconnect?: ReconnectOptions): Promise<void> {
    if (!webSocketUrl) throw new Error("webSocketUrl が空です（番組が放送中でない可能性があります）");
    this.reconnectOpts = reconnect ?? null;
    this.programEnded = false;
    const viewUri = await this.openWebSocket(webSocketUrl, false);
    this.cb.onLog(`viewUri: ${viewUri.slice(0, 60)}…`);
    void this.pollView(viewUri, this.viewAbort.signal);
  }

  get isReconnecting(): boolean {
    return this.reconnecting;
  }

  stop(): void {
    this.reconnecting = false;
    this.abort.abort();
    this.viewAbort.abort();
    clearInterval(this.keepSeatTimer);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.setConnected(false);
  }

  private setConnected(v: boolean): void {
    if (this.connected === v) return;
    this.connected = v;
    this.cb.onConnectionChange?.(v);
  }

  /** 番組の WebSocket に接続し、messageServer の viewUri を返す。接続は座席維持のため開いたままにする。 */
  private openWebSocket(url: string, isReconnect: boolean): Promise<string> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (uri: string) => {
        if (settled) return;
        settled = true;
        resolve(uri);
      };
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => {
        this.cb.onLog(isReconnect ? "WebSocket 再接続" : "WebSocket 接続");
        ws.send(JSON.stringify({ type: "startWatching", data: { reconnect: isReconnect } }));
      };
      ws.onmessage = (e) => {
        let msg: { type?: string; data?: Record<string, unknown> };
        try {
          msg = JSON.parse(String(e.data));
        } catch {
          return;
        }
        switch (msg.type) {
          case "ping":
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "pong" }));
            break;
          case "seat":
            clearInterval(this.keepSeatTimer);
            this.keepSeatTimer = window.setInterval(() => {
              if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "keepSeat" }));
            }, (Number(msg.data?.keepIntervalSec) || 30) * 1000);
            break;
          case "messageServer":
            if (typeof msg.data?.viewUri === "string") done(msg.data.viewUri);
            break;
          case "error":
            this.cb.onLog(`WebSocket error: ${JSON.stringify(msg.data)}`);
            fail(new NicoliveError(String(msg.data?.code ?? "websocket error"), String(msg.data?.code ?? "")));
            break;
          case "disconnect": {
            const reason = String(msg.data?.reason ?? "");
            this.cb.onLog(`WebSocket disconnect: ${reason}`);
            if (TERMINAL_DISCONNECT_REASONS.has(reason)) this.programEnded = true;
            break;
          }
        }
      };
      ws.onclose = (e) => {
        this.cb.onLog(`WebSocket 切断 (${e.code})`);
        if (!settled) {
          fail(new Error(`WebSocket 切断 (${e.code})`));
          return;
        }
        if (this.ws !== ws) return;
        this.ws = null;
        clearInterval(this.keepSeatTimer);
        if (this.reconnectOpts && !this.programEnded && !this.abort.signal.aborted) {
          void this.reconnectLoop();
        } else {
          this.stop();
        }
      };
      ws.onerror = () => fail(new Error("WebSocket 接続失敗"));
    });
  }

  /** WebSocket 切断時に、指数バックオフで wsendpoint を取り直して再接続する */
  private async reconnectLoop(): Promise<void> {
    if (this.reconnecting || !this.reconnectOpts) return;
    this.reconnecting = true;
    const { getUrl, maxAttempts = 5, baseDelayMs = 2000 } = this.reconnectOpts;
    // 古いストリームだけ止め、既読 ID（seenMessages / seenSegments）は引き継いで二重採点を防ぐ
    this.viewAbort.abort();
    this.setConnected(false);

    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (this.abort.signal.aborted || this.programEnded) return;
        this.cb.onReconnecting?.(attempt, maxAttempts);
        const delay = Math.min(30_000, baseDelayMs * 2 ** (attempt - 1));
        this.cb.onLog(`再接続を待機しています (${attempt}/${maxAttempts}, ${delay}ms)`);
        await abortableSleep(delay, this.abort.signal);
        if (this.abort.signal.aborted || this.programEnded) return;
        try {
          const url = await getUrl();
          if (this.abort.signal.aborted || this.programEnded) return;
          const viewUri = await this.openWebSocket(url, true);
          if (this.abort.signal.aborted) {
            this.ws?.close();
            return;
          }
          this.cb.onLog(`再接続成功 viewUri: ${viewUri.slice(0, 60)}…`);
          this.viewAbort = new AbortController();
          void this.pollView(viewUri, this.viewAbort.signal);
          return;
        } catch (err) {
          if (this.abort.signal.aborted) return;
          this.cb.onLog(`再接続失敗 (${attempt}/${maxAttempts}): ${err}`);
          if (err instanceof NicoliveError && TERMINAL_ERROR_CODES.has(err.code)) {
            this.programEnded = true;
            break;
          }
        }
      }
      if (!this.abort.signal.aborted) {
        this.reconnecting = false;
        this.abort.abort();
        this.viewAbort.abort();
        clearInterval(this.keepSeatTimer);
        this.ws = null;
        this.connected = false;
        // 再接続をあきらめたことを確実に通知する
        this.cb.onConnectionChange?.(false);
      }
    } finally {
      this.reconnecting = false;
    }
  }

  /** viewUri を ?at= でたどり続ける。segment が来たら並行して受信する。 */
  private async pollView(viewUri: string, signal: AbortSignal): Promise<void> {
    let at: string = "now";
    while (!signal.aborted) {
      let next: string | null = null;
      try {
        this.stats.viewRequests++;
        const u = new URL(viewUri);
        u.searchParams.set("at", at);
        for await (const entry of this.stream(u.href, ChunkedEntrySchema, signal)) {
          const e = entry.entry;
          if (e.case === "segment" || e.case === "previous") {
            const uri = e.value.uri;
            if (!this.seenSegments.has(uri)) {
              this.seenSegments.add(uri);
              void this.pullSegment(uri, signal);
            }
          } else if (e.case === "next") {
            next = e.value.at.toString();
          }
          // backward（過去コメント）はタイピングゲームでは使わないので読まない
        }
      } catch (err) {
        if (signal.aborted) return;
        this.stats.retries++;
        this.cb.onLog(`view 取得失敗、再試行: ${err}`);
        await abortableSleep(1000, signal);
        continue; // 同じ at で取り直す
      }
      if (signal.aborted) return;
      this.setConnected(true);
      this.cb.onStats(this.stats);
      if (next) at = next;
      else await abortableSleep(1000, signal);
    }
  }

  /** segment を最後まで読む。失敗したら同じ URI で取り直す（重複はメッセージ ID で除く）。 */
  private async pullSegment(uri: string, signal: AbortSignal, attempt = 0): Promise<void> {
    this.stats.segments++;
    this.cb.onStats(this.stats);
    try {
      for await (const m of this.stream(uri, ChunkedMessageSchema, signal)) this.handle(m);
    } catch (err) {
      if (signal.aborted || attempt >= 3) return;
      this.stats.retries++;
      this.cb.onLog(`segment 取得失敗、再試行 ${attempt + 1}: ${err}`);
      await abortableSleep(500 * 2 ** attempt, signal);
      if (signal.aborted) return;
      return this.pullSegment(uri, signal, attempt + 1);
    }
  }

  /**
   * メッセージをコメントにする（Windows 版 LiveCommentMessage.Create と同じ対応）。
   *   - チャット … 一般のコメント。放送者の ID と一致すれば放送者のコメント
   *   - 状態の放送者コメント（marquee）… 放送者のコメント
   *   - 番組終了 … 運営の「/disconnect」
   */
  private handle(m: ChunkedMessage): void {
    if (!m.meta) return;
    const id = m.meta.id;
    if (this.seenMessages.has(id)) {
      this.stats.duplicates++;
      return;
    }
    const at = m.meta.at ? new Date(timestampMs(m.meta.at)) : null;
    let comment: Comment | null = null;

    if (m.payload.case === "message" && m.payload.value.data.case === "chat") {
      const chat = m.payload.value.data.value;
      const userId = chat.rawUserId !== undefined ? chat.rawUserId.toString() : (chat.hashedUserId ?? "");
      comment = {
        id, at, content: chat.content, vpos: chat.vpos, no: chat.no, userId, name: chat.name,
        source: this.broadcasterId !== "" && userId === this.broadcasterId ? CommentSource.Broadcaster : CommentSource.General,
      };
    } else if (m.payload.case === "state") {
      const state = m.payload.value;
      const operator = state.marquee?.display?.operatorComment?.content;
      if (operator && operator.trim() !== "") {
        comment = { id, at, content: operator, vpos: 0, no: 0, userId: "", source: CommentSource.Broadcaster };
      } else if (state.programStatus?.state === ProgramStatus_State.Ended) {
        this.programEnded = true;
        comment = { id, at, content: "/disconnect", vpos: 0, no: 0, userId: "", source: CommentSource.Operator };
      }
    }
    if (!comment) return;

    this.seenMessages.add(id);
    this.stats.comments++;
    this.cb.onComment(comment);
    this.cb.onStats(this.stats);
  }

  /** Worker の api/mpn 経由で長さ区切りの protobuf ストリームを読む */
  private async *stream<D extends DescMessage>(uri: string, schema: D, signal: AbortSignal): AsyncGenerator<MessageShape<D>> {
    const res = await fetch(`api/mpn?url=${encodeURIComponent(uri)}`, { signal });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    yield* sizeDelimitedDecodeStream(schema, chunks(res.body));
  }
}

/** ReadableStream を AsyncIterable にする（Safari の古い版は for await に対応していないため） */
async function* chunks(body: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

/** signal で途中解除できる sleep */
function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
