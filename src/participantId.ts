/**
 * 放送の合計ランキングで、同じ名前の別の人を分けるための仮 ID（Web 版で追加）
 *
 * 配信者のブラウザで、放送（番組）ごとにランダムな値（salt）を作り、このブラウザの中だけに置く（サーバーには送らない）。
 * 公開する採点結果には、salt と参加者のユーザー ID から作ったハッシュの先頭 16 桁だけを入れる。
 * salt を知らなければユーザー ID には戻せず、放送が違えば同じ人でも別の値になる（放送をまたいでたどれない）。
 * 別のブラウザから公開した曲は salt が違うので、同じ人でも別の仮 ID になる。
 */

/** localStorage のキー（src/reset.ts の「すべてのデータを消す」で消える） */
export const PARTICIPANT_SALTS_KEY = "namatyping-participant-salts";
/** 公開した結果は 30 日で消えるので、それより古い放送の salt は捨てる */
const KEEP_MS = 31 * 24 * 60 * 60 * 1000;
/** 仮 ID の形（worker/results.ts にも同じものがある） */
export const PARTICIPANT_ID_PATTERN = /^[0-9a-f]{16}$/;

interface SaltEntry {
  salt: string;
  /** 最後に使った時刻（ミリ秒） */
  at: number;
}

/** localStorage が使えないときのため、ページを開いている間は覚えておく */
const memory = new Map<string, string>();

function randomHex(bytes = 16): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** 放送の salt。なければ作って保存する。古い放送の salt はここで捨てる */
export function programSalt(
  program: string,
  storage?: Storage | null,
  now = Date.now(),
  random: () => string = randomHex,
): string {
  const store = storage === undefined ? defaultStorage() : storage;
  let map: Record<string, SaltEntry> = {};
  try {
    const v: unknown = JSON.parse(store?.getItem(PARTICIPANT_SALTS_KEY) ?? "{}");
    if (v && typeof v === "object" && !Array.isArray(v)) map = v as Record<string, SaltEntry>;
  } catch {
    // 壊れていたら作り直す
  }
  for (const [k, e] of Object.entries(map)) {
    if (!e || typeof e.salt !== "string" || typeof e.at !== "number" || now - e.at > KEEP_MS) delete map[k];
  }
  const salt = map[program]?.salt ?? memory.get(program) ?? random();
  memory.set(program, salt);
  map[program] = { salt, at: now };
  try {
    store?.setItem(PARTICIPANT_SALTS_KEY, JSON.stringify(map));
  } catch {
    // 保存できなくても、ページを開いている間は同じ salt を使う
  }
  return salt;
}

/** 仮 ID（SHA-256(salt:ユーザー ID) の先頭 16 桁） */
export async function participantId(salt: string, userId: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${userId}`)));
  return [...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
