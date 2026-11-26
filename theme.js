// Lyst tema som standard; mørkt tema kan slås på med knappen øverst.
(function () {
  const KEY = "theme";
  const root = document.documentElement;
  const get = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const set = (v) => { try { localStorage.setItem(KEY, v); } catch {} };
  if (get() === "dark") root.dataset.theme = "dark";

  document.addEventListener("DOMContentLoaded", () => {
    const area = document.querySelector(".topbar > .user-area");
    if (!area) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn theme-btn";
    const paint = () => {
      const dark = root.dataset.theme === "dark";
      btn.innerHTML = window.icon ? window.icon(dark ? "sun" : "moon") : (dark ? "☀️" : "🌙");
      btn.setAttribute("aria-label", dark ? "Light mode" : "Dark mode");
      btn.title = btn.getAttribute("aria-label");
    };
    btn.addEventListener("click", () => {
      if (root.dataset.theme === "dark") { delete root.dataset.theme; set("light"); }
      else { root.dataset.theme = "dark"; set("dark"); }
      paint();
    });
    paint();
    area.prepend(btn);
  });
})();
