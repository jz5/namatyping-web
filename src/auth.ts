/**
 * ログイン状態（トークンは Worker が HttpOnly Cookie で持つので、ここからは見えない）
 *
 * ログイン：/play/login に移動 → ニコニコで許可 → /oauth（Worker）→ /play/ に戻る
 */

export interface Me {
  loggedIn: boolean;
  userId: string | null;
}

export async function fetchMe(): Promise<Me> {
  const res = await fetch("api/me");
  return res.ok ? res.json() : { loggedIn: false, userId: null };
}

export function startLogin(): void {
  location.href = "login";
}

/** ログアウトする。サーバーが Cookie を消せなかったら（通信できないときも）エラー */
export async function logout(): Promise<void> {
  const res = await fetch("logout", { method: "POST" });
  if (!res.ok) throw new Error(`ログアウトできませんでした（${res.status}）`);
}
