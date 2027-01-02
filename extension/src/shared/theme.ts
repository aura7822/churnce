/** Light/dark switcher shared by the popup and the settings page. The choice is kept in localStorage (both pages share the extension origin),
 *  so switching in one place changes the other. Applied before first paint where the script loads early. */
const KEY = "churnce.ext.theme";
type Mode = "lofi" | "dark";
/** Lo-fi (the dashboard's default palette) unless the person switched to dark. */
const read = (): Mode => { try { if (localStorage.getItem(KEY) === "dark") return "dark"; } catch { /* storage blocked */ } return "lofi"; };
const apply = (m: Mode) => { document.documentElement.dataset.theme = m; document.documentElement.style.colorScheme = m === "dark" ? "dark" : "light"; };

export function initTheme(): void {
  apply(read());
  const host = document.querySelector<HTMLElement>(".topbar .tools") ?? document.querySelector<HTMLElement>(".topbar");
  if (!host || host.querySelector("#themeBtn")) return;
  const b = document.createElement("button");
  b.type = "button"; b.id = "themeBtn"; b.className = "ghost icon"; b.setAttribute("aria-label", "Switch colour mode");
  const paint = () => {
    const dark = document.documentElement.dataset.theme === "dark";
    b.title = dark ? "Switch to lo-fi theme" : "Switch to dark theme";
    b.innerHTML = dark
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  };
  b.addEventListener("click", () => { const next: Mode = document.documentElement.dataset.theme === "dark" ? "lofi" : "dark"; apply(next); try { localStorage.setItem(KEY, next); } catch { /* ignore */ } paint(); });
  host.appendChild(b); paint();
}
