/**
 * ヘルプのタブ（play/help.html）
 *
 * URL の # でタブを選ぶ（#usage・#differences・#history・#license）。
 * #broadcast のようにタブの中の見出しを指すリンクでは、そのタブを開いてから見出しまで動かす。
 * スクリプトが動かないときは、すべてのタブの中身を続けて表示する。
 */
import { startAnalytics } from "./analytics";

startAnalytics();

const tabs = [...document.querySelectorAll<HTMLAnchorElement>('[role="tab"]')];
const panels = [...document.querySelectorAll<HTMLElement>('[role="tabpanel"]')];

function panelOf(id: string): HTMLElement | null {
  const target = id ? document.getElementById(id) : null;
  return target?.closest<HTMLElement>('[role="tabpanel"]') ?? null;
}

function select(panel: HTMLElement): void {
  for (const p of panels) p.hidden = p !== panel;
  for (const t of tabs) {
    const on = t.getAttribute("aria-controls") === panel.id;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
  }
  document.title = `${tabs.find((t) => t.getAttribute("aria-controls") === panel.id)?.textContent ?? "ヘルプ"} - ニコ生タイピング Web 版`;
}

function route(): void {
  let id = "";
  try {
    id = decodeURIComponent(location.hash.slice(1));
  } catch {
    id = location.hash.slice(1);
  }
  const panel = panelOf(id) ?? panels[0];
  select(panel);
  const target = id ? document.getElementById(id) : null;
  if (target && target !== panel) target.scrollIntoView();
  else window.scrollTo(0, 0);
}

document.body.classList.add("tabbed");
window.addEventListener("hashchange", route);
route();

// 矢印キーでタブを移る
document.querySelector('[role="tablist"]')?.addEventListener("keydown", (e) => {
  const ev = e as KeyboardEvent;
  const i = tabs.indexOf(document.activeElement as HTMLAnchorElement);
  if (i < 0) return;
  const d = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
  if (d === 0) return;
  ev.preventDefault();
  const next = tabs[(i + d + tabs.length) % tabs.length];
  history.replaceState(null, "", next.getAttribute("href"));
  route();
  next.focus();
});
