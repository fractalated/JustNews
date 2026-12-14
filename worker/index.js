// JustNews article fetcher (Cloudflare Worker).
//
// The reader page can't load articles from other websites by itself, so it
// asks this Worker: GET /?url=<article address>. The Worker fetches the page
// and returns { url, status, html } as JSON.
//
// To keep it from being used as a general-purpose proxy, it only fetches
// pages from the newsrooms JustNews uses, and only answers the JustNews page.
//
// It also keeps your topic list:
//   GET /topics  → { topics: [{ name, words: [...] }], updated }
//   PUT /topics  → saves a new list. Needs your passphrase
//                  (Authorization: Bearer <passphrase>), which is stored as the
//                  Worker secret TOPICS_PASSPHRASE.

const NEWS_SITES = [
  'bbc.co.uk', 'bbc.com', 'npr.org', 'pbs.org', 'cbsnews.com', 'abcnews.go.com', 'abcnews.com',
  'nbcnews.com', 'axios.com', 'thehill.com', 'semafor.com', 'newsnationnow.com', 'deseret.com',
  'washingtonexaminer.com', 'cnbc.com', 'aljazeera.com', 'dw.com', 'france24.com', 'cbc.ca',
  'abc.net.au', 'propublica.org', 'kffhealthnews.org', 'statnews.com', 'scotusblog.com',
  'factcheck.org', 'theconversation.com', 'arstechnica.com', 'sciencedaily.com', 'phys.org',
  'nasa.gov', 'apnews.com', 'reuters.com', 'theguardian.com',
];

const ALLOWED_ORIGINS = [
  'https://fractalated.github.io',
  'http://localhost:8080',
];

const MAX_BYTES = 4_000_000;

function allowedSite(hostname) {
  const h = hostname.toLowerCase();
  return NEWS_SITES.some((d) => h === d || h.endsWith('.' + d));
}

function cors(origin) {
  const ok = ALLOWED_ORIGINS.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Vary': 'Origin',
  };
}

function reply(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(origin) },
  });
}

// ── Topics ─────────────────────────────────────────────────
async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}
async function passphraseOk(given, expected) {
  if (!expected || !given) return false;
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
function cleanTopics(list) {
  if (!Array.isArray(list) || list.length > 50) return null;
  const out = [];
  for (const t of list) {
    const name = String(t?.name ?? '').replace(/[\r\n:,]+/g, ' ').trim().slice(0, 60);
    if (!name) continue;
    const words = (Array.isArray(t.words) ? t.words : [])
      .map((w) => String(w).replace(/[\r\n:,]+/g, ' ').trim().slice(0, 60))
      .filter(Boolean).slice(0, 30);
    out.push({ name, words });
  }
  return out;
}
async function topics(request, env, origin) {
  if (request.method === 'GET') {
    const saved = await env.TOPICS.get('topics', { type: 'json' });
    return new Response(JSON.stringify(saved || { topics: [], updated: null }), {
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(origin) },
    });
  }
  if (request.method === 'PUT') {
    if (origin && !ALLOWED_ORIGINS.includes(origin)) return reply({ error: 'Not allowed.' }, 403, origin);
    if (!env.TOPICS_PASSPHRASE) return reply({ error: 'No passphrase has been set up yet.' }, 503, origin);
    const given = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!(await passphraseOk(given, env.TOPICS_PASSPHRASE))) {
      await new Promise((r) => setTimeout(r, 1000)); // slow down guessing
      return reply({ error: 'Wrong passphrase.' }, 401, origin);
    }
    let body;
    try { body = await request.json(); } catch { return reply({ error: 'Bad request.' }, 400, origin); }
    const list = cleanTopics(body?.topics);
    if (!list) return reply({ error: 'Bad topic list.' }, 400, origin);
    const saved = { topics: list, updated: new Date().toISOString() };
    await env.TOPICS.put('topics', JSON.stringify(saved));
    return reply(saved, 200, origin);
  }
  return reply({ error: 'Use GET or PUT.' }, 405, origin);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (new URL(request.url).pathname === '/topics') return topics(request, env, origin);
    if (request.method !== 'GET') return reply({ error: 'Only GET is supported.' }, 405, origin);
    if (origin && !ALLOWED_ORIGINS.includes(origin)) return reply({ error: 'Not allowed.' }, 403, origin);

    const target = new URL(request.url).searchParams.get('url');
    let url;
    try { url = new URL(target); } catch { return reply({ error: 'Give an article address as ?url=' }, 400, origin); }
    if (!/^https?:$/.test(url.protocol)) return reply({ error: 'Only web addresses are allowed.' }, 400, origin);
    if (!allowedSite(url.hostname)) return reply({ error: 'That site is not one of the JustNews sources.' }, 403, origin);

    let res;
    try {
      res = await fetch(url.toString(), {
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; JustNews/1.0; personal news reader)',
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        cf: { cacheTtl: 900, cacheEverything: true },
      });
    } catch (e) {
      return reply({ error: 'Could not reach the site.' }, 502, origin);
    }
    // A redirect must not lead somewhere outside the news sites.
    const finalUrl = new URL(res.url || url.toString());
    if (!allowedSite(finalUrl.hostname)) return reply({ error: 'The site redirected elsewhere.' }, 403, origin);

    const type = res.headers.get('Content-Type') || '';
    if (!/html|xml/i.test(type)) return reply({ error: 'Not a web page.', status: res.status }, 415, origin);

    const buf = await res.arrayBuffer();
    const html = new TextDecoder('utf-8').decode(buf.byteLength > MAX_BYTES ? buf.slice(0, MAX_BYTES) : buf);
    return new Response(JSON.stringify({ url: finalUrl.toString(), status: res.status, html }), {
      status: res.ok ? 200 : 502,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=600',
        ...cors(origin),
      },
    });
  },
};
