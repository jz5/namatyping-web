import { CommentReceiver, fetchProgram, fetchWebSocketUrl, type Stats } from "./nicolive";
import { fetchMe, logout, startLogin, type Me } from "./auth";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = $<HTMLFormElement>("form");
const idInput = $<HTMLInputElement>("id");
const startBtn = $<HTMLButtonElement>("start");
const stopBtn = $<HTMLButtonElement>("stop");
const commentsEl = $("comments");
const logEl = $("log");
const statsEl = $("stats");
const programEl = $("program");

let receiver: CommentReceiver | null = null;
const MAX_ITEMS = 500;

function append(list: HTMLElement, li: HTMLLIElement) {
  const atBottom = list.scrollTop + list.clientHeight >= list.scrollHeight - 4;
  list.append(li);
  while (list.childElementCount > MAX_ITEMS) list.firstElementChild?.remove();
  if (atBottom) list.scrollTop = list.scrollHeight;
}

function line(list: HTMLElement, meta: string, text: string) {
  const li = document.createElement("li");
  const small = document.createElement("small");
  small.textContent = meta;
  li.append(small, text);
  append(list, li);
}

const log = (m: string) => line(logEl, new Date().toLocaleTimeString(), m);

function renderStats(s: Stats) {
  const labels: Record<keyof Stats, string> = {
    comments: "コメント", segments: "segment", viewRequests: "view", retries: "再試行", duplicates: "重複除去",
  };
  statsEl.replaceChildren(
    ...(Object.keys(labels) as (keyof Stats)[]).map((k) => {
      const div = document.createElement("div");
      const dt = document.createElement("dt");
      const dd = document.createElement("dd");
      dt.textContent = labels[k];
      dd.textContent = String(s[k]);
      div.append(dt, dd);
      return div;
    }),
  );
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  receiver?.stop();
  startBtn.disabled = true;
  try {
    const program = await fetchProgram(idInput.value.trim());
    programEl.textContent = `${program.programId}（${program.status}）${program.title}`;
    let wsUrl = program.webSocketUrl;
    if (me.loggedIn) {
      wsUrl = await fetchWebSocketUrl(program.programId);
      log("OAuth（wsendpoint）で接続先を取得");
    } else {
      log("未ログインのため、視聴ページの接続先を使用");
    }
    receiver = new CommentReceiver({
      onComment: (c) => line(commentsEl, `${c.no} ${c.at?.toLocaleTimeString() ?? ""}`, c.content),
      onLog: log,
      onStats: renderStats,
    });
    await receiver.start(wsUrl);
    stopBtn.disabled = false;
  } catch (err) {
    log(`失敗: ${err instanceof Error ? err.message : err}`);
    startBtn.disabled = false;
  } finally {
    void renderAuth();
  }
});

stopBtn.addEventListener("click", () => {
  receiver?.stop();
  receiver = null;
  log("切断しました");
  stopBtn.disabled = true;
  startBtn.disabled = false;
});

// --- ログイン ---
const authStatus = $("auth-status");
const loginBtn = $<HTMLButtonElement>("login");
const logoutBtn = $<HTMLButtonElement>("logout");
let me: Me = { loggedIn: false, userId: null };

async function renderAuth() {
  me = await fetchMe();
  authStatus.textContent = me.loggedIn ? `ログイン中（ユーザー ID ${me.userId}）` : "未ログイン";
  loginBtn.hidden = me.loggedIn;
  logoutBtn.hidden = !me.loggedIn;
}

loginBtn.addEventListener("click", () => startLogin());
logoutBtn.addEventListener("click", async () => {
  await logout();
  log("ログアウトしました");
  await renderAuth();
});

const error = new URLSearchParams(location.search).get("error");
if (error) {
  log(`ログイン失敗（${error}）。もう一度お試しください`);
  history.replaceState(null, "", location.pathname);
}
void renderAuth();
