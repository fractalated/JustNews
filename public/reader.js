// Reader view.
// 1. Gets the article page through JustNews's own fetcher (a Cloudflare
//    Worker, see worker/), since a browser page can't fetch other news sites
//    directly. Backups: the free Jina Reader and allorigins services. If neither works, it tries another
//    newsroom's report of the same story (passed in as &a=Source|url).
// 2. Runs Mozilla Readability on it, the same engine as Firefox Reader View,
//    to keep only the article text and its photos.
// 3. Tidies what's left (captions like "Toggle caption", share buttons, etc.).
(function () {
  const params = new URLSearchParams(location.search);
  const url = params.get('u');
  const art = document.getElementById('article');
  const orig = document.getElementById('original');

  function fail(msg) {
    art.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'error';
    p.textContent = (msg || 'This article could not be shown in reader view.') + ' ';
    if (url) {
      const a = document.createElement('a');
      a.href = url; a.rel = 'noopener';
      a.textContent = 'Open the original page instead.';
      p.append(a);
    }
    art.append(p);
  }

  if (!url || !/^https?:\/\//i.test(url)) return fail('No article address was given.');
  orig.href = url;
  const host = new URL(url).hostname.replace(/^www\./, '');
  const source = params.get('s') || host;
  // The article itself first, then other outlets' versions of the same story.
  const candidates = [{ source, url }];
  for (const v of params.getAll('a')) {
    const i = v.indexOf('|');
    const u = v.slice(i + 1);
    if (i > 0 && /^https?:\/\//i.test(u)) candidates.push({ source: v.slice(0, i), url: u });
  }

  // ── Clean-up rules ──────────────────────────────────────
  const JUNK_IMG = /(logo|icon|avatar|sprite|pixel|badge|placeholder|spacer|blank\.|tracking|1x1|gravatar|emoji|\.svg(\?|$)|\.gif(\?|$)|^data:)/i;
  const JUNK_LINE = /^(advertisement|ad|ads|sponsored|sponsor message|share|share this( article| story| page)?|share on \w+|share via \w+|save|save (article|story)|saved|subscribe|sign up|sign in|log ?in|register|newsletter|read more|related|related (stories|articles|content|topics)|more from .*|follow( us)?|listen( to (this|the) (article|story))?|listen \d+ min|watch|watch now|play|play video|copy link|link copied|print|comments?|skip to( main)? content|image|images?|getty images|reuters|ap|ap photo|afp|toggle caption|hide caption|enlarge this image|loading|close|menu|email|facebook|twitter|x|linkedin|whatsapp|reddit|bluesky|threads|flipboard|gift (this )?article|font size|text size|audio|transcript|see more|show more|expand)\b[^a-z]*$/i;
  const AGO = /^(updated |published )?\d+ (seconds?|minutes?|mins?|hours?|hrs?|days?) ago$/i;
  const FURNITURE = [/^add .{1,40} (on|to) google\b/i, /^in:\s*\S/i, /^(get|start) (unlimited|full) access\b/i, /^already a (member|subscriber)\b/i, /^updated on:/i, /playback speed/i, /^loading ad\b/i];
  // Page parts removed before Readability runs (players, share bars, promos).
  const JUNK_BLOCKS = '[class*="video" i], [class*="player" i], [id*="player" i], [class*="newsletter" i], [class*="subscribe" i], [class*="paywall" i], [class*="promo" i], [class*="related" i], [class*="share" i], [class*="social" i], [class*="advert" i], [class*="ad-slot" i], [class*="sponsor" i], [class*="recirc" i], [class*="most-popular" i], [class*="signup" i], [data-ad], [aria-hidden="true"]';
  const STOP_AT = /^(related (stories|articles|coverage|topics|content|reading)|more (from|on|stories|coverage|news)\b|most (read|popular|viewed)|read (more|next)\b|recommended( for you)?|you (may|might) also like|top stories|latest (news|stories)|sign up for|around the bbc|more on this story|editor'?s picks|trending|popular now|what to read next|explore more|in other news|keep reading|up next)\b/i;
  const PROMO = /(playback speed|next video|more videos|quality ?auto|get unlimited access|already a (member|subscriber)\?|cancel anytime|subscribe now|sign up for (our|the) .{0,30}newsletter|add .{1,40} on google)/i;
  const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

  function fmtDate(s) {
    const d = new Date(s);
    if (!s || isNaN(d)) return '';
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  }

  function readerHref(href) {
    return 'reader.html?u=' + encodeURIComponent(href) + '&s=' + encodeURIComponent(new URL(href).hostname.replace(/^www\./, ''));
  }

  // Shared tidy-up for article HTML, whichever way we got it.
  function tidy(body, title, baseUrl) {
    body.querySelectorAll('script, style, noscript, iframe, video, audio, form, button, input, select, svg, aside, nav').forEach((el) => el.remove());

    // Short lines that are page furniture, not article text.
    for (const el of body.querySelectorAll('p, li, span, div, time, figcaption, h2, h3, h4, h5, h6, strong, em, small')) {
      if (!body.contains(el) || el.querySelector('img, picture')) continue;
      const t = el.textContent.replace(/\s+/g, ' ').trim();
      if (t.length < 60 && (JUNK_LINE.test(t) || AGO.test(t))) el.remove();
      else if (t.length < 200 && FURNITURE.some((re) => re.test(t))) el.remove();
    }
    // Promo / player leftovers: remove the smallest element that contains them.
    for (const el of [...body.querySelectorAll('*')].reverse()) {
      if (!body.contains(el)) continue;
      const t = el.textContent;
      if (t.length < 600 && PROMO.test(t)) el.remove();
    }
    // Lists made only of links ("Recommended stories" boxes).
    for (const list of body.querySelectorAll('ul, ol')) {
      const items = [...list.children];
      if (items.length >= 2 && items.every((li) => { const lt = li.textContent.trim().length; const at = [...li.querySelectorAll('a')].reduce((n, a) => n + a.textContent.trim().length, 0); return lt > 0 && at / lt > 0.8; })) {
        const prev = list.previousElementSibling;
        if (prev && /^H[2-6]$|^P$/.test(prev.tagName) && prev.textContent.trim().length < 80) prev.remove();
        list.remove();
      }
    }
    // "Related stories"-style headings: near the end, cut everything after;
    // in the middle of the article, drop just that box.
    for (const h of body.querySelectorAll('h2, h3, h4, h5, p > strong:only-child')) {
      if (!body.contains(h)) continue;
      const t = h.textContent.trim();
      if (t.length >= 80 || !STOP_AT.test(t)) continue;
      const block = h.closest('p') || h;
      const total = body.textContent.length;
      const pos = body.textContent.indexOf(t);
      if (pos > total * 0.6) {
        let n = block;
        while (n && n !== body) { let next = n.nextElementSibling; while (next) { const after = next.nextElementSibling; next.remove(); next = after; } n = n.parentElement; }
        block.remove();
      } else {
        block.remove();
      }
    }
    // Duplicate headline at the top.
    const firstHead = body.querySelector('h1, h2');
    if (firstHead && norm(firstHead.textContent) === norm(title)) firstHead.remove();
    body.querySelectorAll('h1').forEach((h) => { const h2 = document.createElement('h2'); h2.innerHTML = h.innerHTML; h.replaceWith(h2); });

    // Photos: keep real pictures, drop icons and tiny images.
    for (const img of body.querySelectorAll('img')) {
      const src = img.getAttribute('src') || '';
      if (!src || JUNK_IMG.test(src) || /\b(logo|icon|avatar|headshot)\b/i.test(img.alt || '')) { img.remove(); continue; }
      const w = +img.getAttribute('width'), h = +img.getAttribute('height');
      if ((w && w < 120) || (h && h < 80)) { img.remove(); continue; }
      img.removeAttribute('width'); img.removeAttribute('height'); img.removeAttribute('style');
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => img.remove());
      img.addEventListener('load', () => { if (img.naturalWidth < 140 || img.naturalHeight < 90) img.remove(); });
    }
    // Links in the article open in reader view too, in a new tab.
    for (const a of body.querySelectorAll('a[href]')) {
      let href;
      try { href = new URL(a.getAttribute('href'), baseUrl).href; } catch { href = ''; }
      if (!/^https?:/.test(href) || !a.textContent.trim() && !a.querySelector('img')) { a.replaceWith(...a.childNodes); continue; }
      a.href = readerHref(href);
      a.target = '_blank';
      a.rel = 'noopener';
    }
    // Empty leftovers.
    for (const el of [...body.querySelectorAll('p, div, figure, span, li, ul, section')].reverse()) {
      if (!el.textContent.trim() && !el.querySelector('img')) el.remove();
    }
  }

  function show({ title, byline, date, html, baseUrl, leadImage }, cand) {
    const body = document.createElement('div');
    body.innerHTML = DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'video', 'audio'] });
    // If the article body opens with its own headline, use that one.
    const top = body.querySelector('h1, h2');
    if (top) {
      const before = body.textContent.indexOf(top.textContent);
      if (before >= 0 && before < 40 && top.textContent.trim().length > 15) { title = top.textContent.replace(/\s+/g, ' ').trim(); top.remove(); }
    }
    tidy(body, title, baseUrl);
    if (leadImage && !body.querySelector('img') && !JUNK_IMG.test(leadImage)) {
      const img = document.createElement('img');
      img.src = leadImage; img.alt = ''; img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => img.remove());
      body.prepend(img);
    }

    art.innerHTML = '';
    if (cand.url !== url) {
      // We fell back to another outlet's report of the same story.
      const note = document.createElement('p');
      note.className = 'swap';
      note.append(source + '’s page couldn’t be loaded right now, so here is ' + cand.source + '’s report of the same story. ');
      const a = document.createElement('a');
      a.href = url; a.rel = 'noopener'; a.textContent = 'Open the ' + source + ' page';
      note.append(a, '.');
      art.append(note);
      orig.href = cand.url;
    }
    if (title) {
      const h1 = document.createElement('h1');
      h1.textContent = title;
      art.append(h1);
      document.title = title + ' — JustNews';
    }
    const by = document.createElement('p');
    by.className = 'byline';
    let bl = (byline || '').replace(/\s+/g, ' ').trim();
    if (!/[a-z]{2,}.*[a-z]{2,}/i.test(bl.replace(/^by\b/i, ''))) bl = '';
    by.textContent = [cand.source, bl.length < 120 ? bl : '', fmtDate(date)].filter(Boolean).join(' · ');
    art.append(by);

    art.append(body);

    const words = body.textContent.trim().split(/\s+/).length;
    const end = document.createElement('p');
    end.className = 'endnote';
    end.textContent = words < 120 ? 'Only part of this page could be shown in reader view. ' : 'Reader view of an article from ' + cand.source + '. ';
    const a = document.createElement('a');
    a.href = cand.url; a.rel = 'noopener'; a.textContent = 'Original page';
    end.append(a, '.');
    art.append(end);
    return words;
  }

  // Ways to get a page's full HTML. Each returns { html, baseUrl, title, date }.
  const OWN_FETCHER = 'https://justnews-fetch.fractalated.workers.dev/?url=';
  async function fromWorker(u) {
    const r = await fetch(OWN_FETCHER + encodeURIComponent(u), { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    if (!data?.html || data.html.length < 2000) throw new Error('too short');
    return { html: data.html, baseUrl: data.url || u };
  }
  async function fromJina(u) {
    const r = await fetch('https://r.jina.ai/' + u, { headers: { Accept: 'application/json', 'X-Return-Format': 'html' }, signal: AbortSignal.timeout(25000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = (await r.json()).data;
    if (!data?.html) throw new Error('no html');
    return { html: data.html, baseUrl: data.finalUrl || data.url || u, title: data.title, date: data.publishedTime };
  }
  async function fromAllOrigins(u) {
    const r = await fetch('https://api.allorigins.win/raw?url=' + encodeURIComponent(u), { signal: AbortSignal.timeout(25000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const html = await r.text();
    if (html.length < 2000) throw new Error('too short');
    return { html, baseUrl: u };
  }

  // Full page HTML → Readability → article.
  function extract(page) {
    const baseUrl = page.baseUrl;
    const doc = new DOMParser().parseFromString(page.html, 'text/html');
    const base = doc.createElement('base');
    base.href = baseUrl;
    doc.head.prepend(base);
    // Many sites lazy-load photos; point src at the real image before parsing.
    for (const img of doc.querySelectorAll('img')) {
      const real = img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('data-lazy-src');
      if (real) img.setAttribute('src', real);
      const srcset = img.getAttribute('data-srcset') || img.getAttribute('srcset');
      if (srcset && (!img.getAttribute('src') || /^data:/.test(img.getAttribute('src')))) {
        const best = srcset.split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean).pop();
        if (best) img.setAttribute('src', best);
      }
      img.removeAttribute('srcset');
    }
    doc.querySelectorAll('picture source').forEach((s) => s.remove());
    const rawDoc = doc.cloneNode(true);
    for (const el of doc.querySelectorAll(JUNK_BLOCKS)) {
      if (el.isConnected && el.tagName !== 'BODY' && el.tagName !== 'HTML' && !el.querySelector('h1') && el.textContent.length < 2000 &&
          [...el.querySelectorAll('p')].filter((p) => p.textContent.trim().length > 80).length < 2) el.remove();
    }
    const meta = (sel) => doc.querySelector(sel)?.getAttribute('content') || '';
    let leadImage = meta('meta[property="og:image"]') || meta('meta[name="twitter:image"]');
    try { leadImage = leadImage ? new URL(leadImage, baseUrl).href : ''; } catch { leadImage = ''; }
    const date = meta('meta[property="article:published_time"]') || page.date;
    // Parse both the pre-cleaned page and the untouched page; use the cleaned
    // one unless the clean-up cost real article text.
    const words = (a) => (a?.textContent || '').trim().split(/\s+/).length;
    const cleaned = new Readability(doc, { charThreshold: 400 }).parse();
    const raw = new Readability(rawDoc, { charThreshold: 400 }).parse();
    const article = words(cleaned) >= 0.7 * words(raw) ? cleaned : raw;
    if (!article || words(article) < 150) throw new Error('not an article');
    return { title: article.title || page.title, byline: article.byline, date: article.publishedTime || date, html: article.content, baseUrl, leadImage };
  }

  // Last resort for the original article: the reader service's text version.
  async function viaText(cand) {
    const r = await fetch('https://r.jina.ai/' + cand.url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(25000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = (await r.json()).data;
    if (!data?.content) throw new Error('empty');
    let title = (data.title || '').trim();
    let content = data.content.replace(/!\[Image \d+:?\s*([^\]]*)\]/g, '![$1]');
    const head = content.match(/^\s*(?:#{1,2}\s+(.+)|(.+)\n=+)[ \t]*\n/);
    if (head) { title = (head[1] || head[2]).replace(/[*_]/g, '').trim(); content = content.slice(head[0].length); }
    // Drop lines made only of links (menus).
    content = content.split('\n').filter((l) => !/^\s*([*\-+]|\d+\.)?\s*(\[[^\]]*\]\([^)]*\)[\s|·•,/]*)+$/.test(l)).join('\n');
    return show({ title, date: data.publishedTime, html: marked.parse(content), baseUrl: data.url || cand.url }, cand);
  }

  // Runs several attempts at once and returns the result of the earliest one
  // in the list that succeeds. Once any attempt has succeeded, earlier ones
  // get a few more seconds before we settle for the one we have.
  function pick(attempts, graceMs = 5000) {
    const tasks = attempts.map(([get, cand]) => get(cand.url).then((page) => ({ article: extract(page), cand })));
    return new Promise((resolve) => {
      const results = tasks.map(() => undefined);
      let timer = null;
      const best = () => results.find((r) => r && r.ok);
      const check = () => {
        for (const r of results) {
          if (r === undefined) {
            if (!timer && best()) timer = setTimeout(() => resolve(best().v), graceMs);
            return;
          }
          if (r.ok) { clearTimeout(timer); return resolve(r.v); }
        }
        resolve(null);
      };
      tasks.forEach((t, i) => t.then((v) => { results[i] = { ok: true, v }; check(); }, () => { results[i] = { ok: false }; check(); }));
    });
  }

  // 1. Our own fetcher for the article (fast, no outside service).
  // 2. Jina for the article, and our fetcher for other outlets' versions, together.
  // 3. The slower backups for everything.
  async function run() {
    const [first, ...others] = candidates.slice(0, 4);
    const rounds = [
      [[fromWorker, first]],
      [[fromJina, first], ...others.map((c) => [fromWorker, c])],
      [[fromAllOrigins, first], ...others.flatMap((c) => [[fromJina, c], [fromAllOrigins, c]])],
    ];
    for (const round of rounds) {
      const r = await pick(round);
      if (r) return show(r.article, r.cand);
    }
    return viaText(first);
  }

  const slow = setTimeout(() => {
    const l = art.querySelector('.loading');
    if (l) l.textContent = 'Still loading… trying other routes to this story.';
  }, 4000);
  run().catch(() => fail()).finally(() => clearTimeout(slow));
})();
