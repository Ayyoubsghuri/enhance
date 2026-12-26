const saved = (() => { try { return JSON.parse(localStorage.settings ?? '{}'); } catch { return {}; } })();
export const settings = new Proxy({ strength: 0.85, color: true, format: 'jpg', welcomed: false, ...saved }, {
  set(o, k, v) { o[k] = v; try { localStorage.settings = JSON.stringify(o); } catch { /* private mode */ } return true; },
});
