// @vitest-environment jsdom
/**
 * ニコ生のコメント受信（src/nicolive.ts）
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommentReceiver } from "../src/nicolive";

class FakeWebSocket {
  static readonly OPEN = 1;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];

  constructor(readonly url: string) {
    FakeWebSocket.last = this;
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  static last: FakeWebSocket | null = null;
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeWebSocket.last = null;
});

describe("CommentReceiver", () => {
  it("messageServer を受け取る前に切断されたら、start() がエラーで終わる", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const receiver = new CommentReceiver({ onComment() {}, onLog() {}, onStats() {} });
    const p = receiver.start("wss://example.com/ws");
    const ws = FakeWebSocket.last!;
    ws.onopen?.();
    ws.onclose?.({ code: 1006 });
    await expect(p).rejects.toThrow("WebSocket 切断（1006）");
  });

  it("壊れた JSON を受け取っても落ちない", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const receiver = new CommentReceiver({ onComment() {}, onLog() {}, onStats() {} });
    const p = receiver.start("wss://example.com/ws");
    const ws = FakeWebSocket.last!;
    ws.onopen?.();
    ws.onmessage?.({ data: "not-json" });
    ws.onclose?.({ code: 1000 });
    await expect(p).rejects.toThrow("WebSocket 切断（1000）");
  });

  it("stop() 後に seat が届いても keepSeat タイマーを作り直さない", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal("WebSocket", FakeWebSocket);
      const receiver = new CommentReceiver({ onComment() {}, onLog() {}, onStats() {} });
      const p = receiver.start("wss://example.com/ws");
      const ws = FakeWebSocket.last!;
      ws.onopen?.();
      receiver.stop();
      // 閉じる直前にキューに残っていた seat が届いたケース
      ws.readyState = FakeWebSocket.OPEN;
      ws.onmessage?.({ data: JSON.stringify({ type: "seat", data: { keepIntervalSec: 1 } }) });
      ws.onclose?.({ code: 1000 });
      await expect(p).rejects.toThrow("WebSocket 切断（1000）");
      const before = ws.sent.length;
      vi.advanceTimersByTime(5000);
      expect(ws.sent.length).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });
});
