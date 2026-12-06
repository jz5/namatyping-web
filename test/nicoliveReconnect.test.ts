// @vitest-environment jsdom
/**
 * WebSocket 切断時の自動再接続（src/nicolive.ts）
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommentReceiver, disconnectMessage, fetchWebSocketUrl, NicoliveError, type ReconnectOptions } from "../src/nicolive";

class FakeWebSocket {
  static readonly OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  closed = false;

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
    queueMicrotask(() => {
      this.onopen?.();
    });
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
    this.closed = true;
  }
  receive(obj: unknown) {
    this.onmessage?.({ data: JSON.stringify(obj) });
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

function emptyStreamResponse(): Response {
  return new Response(new Uint8Array(0), { status: 200 });
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeWebSocket.instances = [];
});

describe("WebSocket 自動再接続", () => {
  it("一時的な切断後に wsendpoint を取り直して再接続する", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => emptyStreamResponse()),
    );
    const reconnecting: [number, number][] = [];
    const states: boolean[] = [];
    const receiver = new CommentReceiver({
      onComment() {},
      onLog() {},
      onStats() {},
      onConnectionChange: (v) => states.push(v),
      onReconnecting: (a, m) => reconnecting.push([a, m]),
    });

    const getUrl = vi.fn(async () => "wss://example.com/ws2");
    const startP = receiver.start("wss://example.com/ws1", { getUrl, maxAttempts: 3, baseDelayMs: 1 });
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const ws1 = FakeWebSocket.instances[0];
    ws1.receive({ type: "messageServer", data: { viewUri: "https://mpn.live.nicovideo.jp/api/view/v1" } });
    await startP;
    await vi.waitFor(() => expect(states).toContain(true));

    // 一時切断を起こす → 自動で ws2 に再接続する
    ws1.drop(1006);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    const ws2 = FakeWebSocket.instances[1];
    expect(getUrl).toHaveBeenCalledTimes(1);
    expect(reconnecting).toEqual([[1, 3]]);
    await vi.waitFor(() => expect(ws2.sent.some((s) => s.includes('"reconnect":true'))).toBe(true));

    ws2.receive({ type: "messageServer", data: { viewUri: "https://mpn.live.nicovideo.jp/api/view/v2" } });
    await vi.waitFor(() => expect(states.at(-1)).toBe(true));
    expect(receiver.isReconnecting).toBe(false);
    receiver.stop();
  });

  it("番組終了（END_PROGRAM）による切断では再接続しない", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => emptyStreamResponse()),
    );
    const getUrl = vi.fn(async () => "wss://example.com/ws2");
    const receiver = new CommentReceiver({ onComment() {}, onLog() {}, onStats() {} });

    const startP = receiver.start("wss://example.com/ws1", { getUrl, maxAttempts: 3, baseDelayMs: 1 });
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const ws1 = FakeWebSocket.instances[0];
    ws1.receive({ type: "messageServer", data: { viewUri: "https://mpn.live.nicovideo.jp/api/view/v1" } });
    await startP;

    ws1.receive({ type: "disconnect", data: { reason: "END_PROGRAM" } });
    ws1.drop(1000);
    await new Promise((r) => setTimeout(r, 20));
    expect(getUrl).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("再接続が PROGRAM_ENDED で失敗したら以降の試行を止めて切断通知する", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => emptyStreamResponse()),
    );
    const states: boolean[] = [];
    const receiver = new CommentReceiver({
      onComment() {},
      onLog() {},
      onStats() {},
      onConnectionChange: (v) => states.push(v),
    });

    const getUrl = vi.fn(async () => {
      throw new NicoliveError("ended", "PROGRAM_ENDED");
    });
    const startP = receiver.start("wss://example.com/ws1", { getUrl, maxAttempts: 3, baseDelayMs: 1 });
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    FakeWebSocket.instances[0].receive({ type: "messageServer", data: { viewUri: "https://mpn.live.nicovideo.jp/api/view/v1" } });
    await startP;
    await vi.waitFor(() => expect(states).toContain(true));

    FakeWebSocket.instances[0].drop(1006);
    await vi.waitFor(() => expect(getUrl).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(receiver.isReconnecting).toBe(false));
    expect(states.at(-1)).toBe(false);
  });

  it("バックオフの待ち中に stop() したら再接続しない", async () => {
    const { receiver, getUrl, reconnecting } = await connected({ maxAttempts: 3, baseDelayMs: 50 });
    FakeWebSocket.instances[0].drop(1006);
    await vi.waitFor(() => expect(reconnecting).toEqual([[1, 3]]));
    receiver.stop();
    await new Promise((r) => setTimeout(r, 120));
    expect(getUrl).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(receiver.isReconnecting).toBe(false);
  });

  it("maxAttempts まで失敗したら、再接続をやめて切断を知らせる", async () => {
    const getUrl = vi.fn(async (): Promise<string> => {
      throw new Error("network");
    });
    const { receiver, changes } = await connected({ getUrl, maxAttempts: 2, baseDelayMs: 1 });
    FakeWebSocket.instances[0].drop(1006);
    await vi.waitFor(() => expect(changes.at(-1)).toEqual({ connected: false, reason: undefined, reconnecting: false }));
    expect(getUrl).toHaveBeenCalledTimes(2);
    expect(receiver.isReconnecting).toBe(false);
  });

  it("再接続中に番組が終わったら、再接続をやめて理由とともに切断を知らせる", async () => {
    const { getUrl, changes } = await connected({ maxAttempts: 5, baseDelayMs: 1 });
    FakeWebSocket.instances[0].drop(1006);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    const ws2 = FakeWebSocket.instances[1];
    ws2.receive({ type: "disconnect", data: { reason: "END_PROGRAM" } });
    ws2.drop(1000);
    await vi.waitFor(() => expect(changes.at(-1)).toEqual({ connected: false, reason: "END_PROGRAM", reconnecting: false }));
    await new Promise((r) => setTimeout(r, 20));
    expect(getUrl).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("TAKEOVER による切断では再接続せず、理由を知らせる", async () => {
    const { getUrl, changes } = await connected({ maxAttempts: 3, baseDelayMs: 1 });
    const ws1 = FakeWebSocket.instances[0];
    ws1.receive({ type: "disconnect", data: { reason: "TAKEOVER" } });
    ws1.drop(1000);
    await vi.waitFor(() => expect(changes.at(-1)).toEqual({ connected: false, reason: "TAKEOVER", reconnecting: false }));
    expect(getUrl).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("再接続の試みが error で失敗したら、その WebSocket を閉じてから次を試す", async () => {
    const { receiver } = await connected({ maxAttempts: 3, baseDelayMs: 1 });
    FakeWebSocket.instances[0].drop(1006);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    const ws2 = FakeWebSocket.instances[1];
    await vi.waitFor(() => expect(ws2.sent.length).toBeGreaterThan(0));
    ws2.receive({ type: "error", data: { code: "INTERNAL_SERVERERROR" } });
    expect(ws2.closed).toBe(true);
    expect(ws2.onmessage).toBeNull();
    expect(ws2.onclose).toBeNull();
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(3));
    FakeWebSocket.instances[2].receive({ type: "messageServer", data: { viewUri: "https://mpn.live.nicovideo.jp/api/view/v3" } });
    await vi.waitFor(() => expect(receiver.isReconnecting).toBe(false));
    receiver.stop();
    expect(FakeWebSocket.instances[2].closed).toBe(true);
  });

  it("再接続で messageServer が来ないままなら、時間切れで閉じて次を試す", async () => {
    const { getUrl, changes } = await connected({ maxAttempts: 3, baseDelayMs: 1, openTimeoutMs: 20 });
    FakeWebSocket.instances[0].drop(1006);
    // 3 回とも時間切れになり、あきらめて切断を知らせる
    await vi.waitFor(() => expect(changes.at(-1)).toEqual({ connected: false, reason: undefined, reconnecting: false }));
    expect(getUrl).toHaveBeenCalledTimes(3);
    expect(FakeWebSocket.instances).toHaveLength(4);
    for (const ws of FakeWebSocket.instances.slice(1)) expect(ws.closed).toBe(true);
  });

  it("wsendpoint が 401（ログインの期限切れ）なら、すぐに再接続をやめて UNAUTHORIZED を知らせる", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input).startsWith("api/wsendpoint") ? new Response("", { status: 401 }) : emptyStreamResponse(),
    );
    const getUrl = vi.fn(() => fetchWebSocketUrl("lv1"));
    const { changes } = await connected({ getUrl, maxAttempts: 5, baseDelayMs: 1 }, fetchMock);
    FakeWebSocket.instances[0].drop(1006);
    await vi.waitFor(() => expect(changes.at(-1)).toEqual({ connected: false, reason: "UNAUTHORIZED", reconnecting: false }));
    await new Promise((r) => setTimeout(r, 20));
    expect(getUrl).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(disconnectMessage("UNAUTHORIZED")).toContain("ログインし直して");
  });
});

/** ws1 で messageServer まで受け取り、受信できた状態の CommentReceiver を返す */
async function connected(
  opts: Partial<ReconnectOptions>,
  fetchMock: (input: RequestInfo | URL) => Promise<Response> = async () => emptyStreamResponse(),
) {
  vi.stubGlobal("WebSocket", FakeWebSocket);
  vi.stubGlobal("fetch", vi.fn(fetchMock));
  const changes: { connected: boolean; reason: string | undefined; reconnecting: boolean }[] = [];
  const reconnecting: [number, number][] = [];
  const receiver: CommentReceiver = new CommentReceiver({
    onComment() {},
    onLog() {},
    onStats() {},
    onConnectionChange: (v, reason) => changes.push({ connected: v, reason, reconnecting: receiver.isReconnecting }),
    onReconnecting: (a, m) => reconnecting.push([a, m]),
  });
  const getUrl = opts.getUrl ?? vi.fn(async () => "wss://example.com/ws2");
  const startP = receiver.start("wss://example.com/ws1", { ...opts, getUrl });
  await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
  FakeWebSocket.instances[0].receive({ type: "messageServer", data: { viewUri: "https://mpn.live.nicovideo.jp/api/view/v1" } });
  await startP;
  await vi.waitFor(() => expect(changes.some((c) => c.connected)).toBe(true));
  return { receiver, getUrl, changes, reconnecting };
}
