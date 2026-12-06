/**
 * 合計ランキング用の仮 ID（src/participantId.ts）
 */
import { describe, expect, it } from "vitest";
import { PARTICIPANT_ID_PATTERN, PARTICIPANT_SALTS_KEY, participantId, programSalt } from "../src/participantId";

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

const DAY = 24 * 60 * 60 * 1000;

describe("合計ランキング用の仮 ID", () => {
  it("放送ごとに salt を作って保存し、同じ放送では同じ salt を使う", () => {
    const st = new MemoryStorage() as unknown as Storage;
    let n = 0;
    const random = () => `salt${++n}`;
    expect(programSalt("lv1", st, 0, random)).toBe("salt1");
    expect(programSalt("lv1", st, DAY, random)).toBe("salt1");
    expect(programSalt("lv2", st, DAY, random)).toBe("salt2");
    expect(Object.keys(JSON.parse(st.getItem(PARTICIPANT_SALTS_KEY)!))).toEqual(["lv1", "lv2"]);
  });

  it("31 日より前から使っていない放送の salt は捨てる", () => {
    const st = new MemoryStorage() as unknown as Storage;
    programSalt("lv1", st, 0, () => "old");
    programSalt("lv2", st, 32 * DAY, () => "new");
    expect(Object.keys(JSON.parse(st.getItem(PARTICIPANT_SALTS_KEY)!))).toEqual(["lv2"]);
  });

  it("保存が壊れていても作り直す", () => {
    const st = new MemoryStorage() as unknown as Storage;
    st.setItem(PARTICIPANT_SALTS_KEY, "{broken");
    expect(programSalt("lv3", st, 0, () => "s")).toBe("s");
  });

  it("仮 ID は 16 桁の 16 進数。salt が同じなら同じ値、salt やユーザー ID が違えば別の値", async () => {
    const a = await participantId("s1", "12345");
    expect(a).toMatch(PARTICIPANT_ID_PATTERN);
    expect(await participantId("s1", "12345")).toBe(a);
    expect(await participantId("s2", "12345")).not.toBe(a);
    expect(await participantId("s1", "12346")).not.toBe(a);
    expect(a).not.toContain("12345");
  });
});
