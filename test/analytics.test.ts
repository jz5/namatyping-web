// @vitest-environment jsdom
/**
 * アクセス解析（src/analytics.ts）を本番のホストだけで読み込むか
 */
import { describe, expect, it } from "vitest";
import { ANALYTICS_HOST, analyticsScript } from "../src/analytics";

describe("アクセス解析", () => {
  it("本番のホストでは Cloudflare Web Analytics のスクリプトを作る", () => {
    const s = analyticsScript(document, ANALYTICS_HOST, "abc")!;
    expect(s.src).toBe("https://static.cloudflareinsights.com/beacon.min.js");
    expect(s.type).toBe("module");
    expect(JSON.parse(s.getAttribute("data-cf-beacon")!)).toEqual({ token: "abc", spa: false });
  });

  it("手元の開発サーバーやほかのホストでは読み込まない", () => {
    expect(analyticsScript(document, "localhost", "abc")).toBeNull();
    expect(analyticsScript(document, "example.com", "abc")).toBeNull();
  });

  it("トークンが空なら読み込まない", () => {
    expect(analyticsScript(document, ANALYTICS_HOST, "")).toBeNull();
  });
});
