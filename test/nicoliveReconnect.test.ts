// @vitest-environment jsdom
/**
 * WebSocket 切断時の自動再接続（src/nicolive.ts）
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommentReceiver, NicoliveError } from "../src/nicolive";

class FakeWebSocket {
  static readonly OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];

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
});
