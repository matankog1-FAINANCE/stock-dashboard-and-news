// Free Cloudflare Worker that stores each visitor's watchlist under an anonymous id.
// Routes:
//   GET  /w/:id        -> {"tickers":[...],"updated":"..."}   (the visitor's own list)
//   PUT  /w/:id        body {"tickers":[...]}                  (save / replace; empty list deletes)
//   GET  /tickers      -> {"tickers":{"AAPL":3,...},"lists":N,"updated":"..."}  (union for the daily scan; no ids)
//   GET  /tickers.txt  -> "AAPL,MSFT,..." (same union, most-followed first)
// Storage: KV namespace bound as WATCH. Tickers are also kept in the key's metadata,
// so /tickers needs only list() calls.

const ID_RE = /^[A-Za-z0-9_-]{16,32}$/;
const TICKER_RE = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const MAX_TICKERS = 80;

function cors(env, req) {
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const h = { 'Vary': 'Origin' };
  if (allowed.includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'GET, PUT, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Content-Type';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

function json(data, status, extra) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });
}

function clean(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const x of list) {
    if (typeof x !== 'string') continue;
    const t = x.trim().toUpperCase();
    if (TICKER_RE.test(t) && !out.includes(t)) out.push(t);
    if (out.length >= MAX_TICKERS) break;
  }
  return out;
}

async function union(env) {
  const counts = {};
  let lists = 0, cursor;
  do {
    const page = await env.WATCH.list({ prefix: 'w:', cursor });
    for (const k of page.keys) {
      const ts = ((k.metadata && k.metadata.t) || '').split(',').filter(Boolean);
      if (!ts.length) continue;
      lists++;
      for (const t of ts) counts[t] = (counts[t] || 0) + 1;
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  const sorted = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b));
  const tickers = {};
  for (const t of sorted) tickers[t] = counts[t];
  return { tickers, lists, updated: new Date().toISOString() };
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const ch = cors(env, req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: ch });

    if (url.pathname === '/tickers' || url.pathname === '/tickers.txt') {
      if (req.method !== 'GET') return json({ error: 'method' }, 405, ch);
      const cache = caches.default;
      const key = new Request(url.origin + url.pathname);
      let res = await cache.match(key);
      if (!res) {
        const u = await union(env);
        res = url.pathname === '/tickers.txt'
          ? new Response(Object.keys(u.tickers).join(','), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
          : json(u);
        res = new Response(res.body, res);
        res.headers.set('Cache-Control', 'public, max-age=300');
        ctx.waitUntil(cache.put(key, res.clone()));
      }
      res = new Response(res.body, res);
      res.headers.set('Access-Control-Allow-Origin', '*');
      return res;
    }

    const m = url.pathname.match(/^\/w\/([^/]+)$/);
    if (!m || !ID_RE.test(m[1])) return json({ error: 'not found' }, 404, ch);
    const key = 'w:' + m[1];

    if (req.method === 'GET') {
      const v = await env.WATCH.get(key, 'json');
      return json(v || { tickers: [], updated: null }, 200, ch);
    }

    if (req.method === 'PUT') {
      if (!ch['Access-Control-Allow-Origin']) return json({ error: 'origin' }, 403, ch);
      const len = Number(req.headers.get('Content-Length') || 0);
      if (len > 4096) return json({ error: 'too large' }, 413, ch);
      let body;
      try { body = JSON.parse((await req.text()).slice(0, 4096)); } catch (e) { return json({ error: 'bad json' }, 400, ch); }
      const tickers = clean(body && body.tickers);
      if (!tickers) return json({ error: 'bad tickers' }, 400, ch);
      if (!tickers.length) { await env.WATCH.delete(key); return json({ tickers: [], updated: null }, 200, ch); }
      const old = await env.WATCH.get(key, 'json');
      if (old && JSON.stringify(old.tickers) === JSON.stringify(tickers)) return json(old, 200, ch);
      const v = { tickers, updated: new Date().toISOString() };
      await env.WATCH.put(key, JSON.stringify(v), { metadata: { t: tickers.join(',') } });
      return json(v, 200, ch);
    }

    return json({ error: 'method' }, 405, ch);
  },
};
