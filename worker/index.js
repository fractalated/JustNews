// JustNews article fetcher (Cloudflare Worker).
//
// The reader page can't load articles from other websites by itself, so it
// asks this Worker: GET /?url=<article address>. The Worker fetches the page
// and returns { url, status, html } as JSON.
//
// To keep it from being used as a general-purpose proxy, it only fetches
// pages from the newsrooms JustNews uses, and only answers the JustNews page.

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
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Vary': 'Origin',
  };
}

function reply(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(origin) },
  });
}

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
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
