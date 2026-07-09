/** Minimal hash router with per-view cleanup (clears timers/polling on leave). */
let cleanup = null;
let routes = [];

export function defineRoutes(defs) {
  routes = defs; // [{ pattern: RegExp, view: { render } }]
}

export function navigate(hash) {
  if (location.hash === hash) handleRoute();
  else location.hash = hash;
}

async function handleRoute() {
  if (cleanup) {
    try { cleanup(); } catch (_) { /* ignore */ }
    cleanup = null;
  }
  const hash = location.hash || '#/';
  const root = document.getElementById('app');
  for (const { pattern, view } of routes) {
    const m = hash.match(pattern);
    if (m) {
      cleanup = (await view.render(root, m.slice(1))) || null;
      window.scrollTo(0, 0);
      return;
    }
  }
  // fallback
  location.hash = '#/';
}

export function startRouter() {
  window.addEventListener('hashchange', handleRoute);
  handleRoute();
}
