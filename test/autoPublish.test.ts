/**
 * 採点結果の自動公開（src/autoPublish.ts）
 */
import { describe, expect, it } from "vitest";
import { AutoPublish } from "../src/autoPublish";

describe("自動の公開", () => {
  it("番組に接続して 1 回公開すると、その番組でオンになる。番組なし・別の番組ではオフ", () => {
    const a = new AutoPublish<string>();
    expect(a.isOn("lv1")).toBe(false);
    expect(a.published(undefined)).toBe(false);
    expect(a.isOn("")).toBe(false);
    expect(a.published("lv1")).toBe(true);
    expect(a.isOn("lv1")).toBe(true);
    // 2 回目はもうオンなので、新しくオンにしたことにはしない（知らせを 2 度出さない）
    expect(a.published("lv1")).toBe(false);
    expect(a.isOn("lv2")).toBe(false);
  });

  it("チェックを外した番組では、手で公開してもオンに戻さない。チェックを入れ直せばオン", () => {
    const a = new AutoPublish<string>();
    a.published("lv1");
    a.set("lv1", false);
    expect(a.isOn("lv1")).toBe(false);
    expect(a.published("lv1")).toBe(false);
    expect(a.isOn("lv1")).toBe(false);
    a.set("lv1", true);
    expect(a.isOn("lv1")).toBe(true);
    // 別の番組で外しても、オンの番組は変わらない
    a.set("lv2", false);
    expect(a.isOn("lv1")).toBe(true);
    // 公開する前にチェックを入れておける
    const b = new AutoPublish<string>();
    b.set("lv3", true);
    expect(b.isOn("lv3")).toBe(true);
  });

  it("預かった中身は 1 回だけ取り出せる。外したり手で公開したら捨てる", () => {
    const a = new AutoPublish<string>();
    a.set("lv1", true);
    a.hold("曲 A");
    a.hold("曲 B");
    expect(a.take()).toBe("曲 B");
    expect(a.take()).toBeNull();
    a.hold("曲 C");
    a.clear();
    expect(a.take()).toBeNull();
    a.hold("曲 D");
    a.set("lv1", false);
    expect(a.take()).toBeNull();
  });
});
