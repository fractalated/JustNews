// JustNews builder.
// Reads topics.txt and sources.json, gathers headlines from the built-in
// news feeds, drops clickbait / rage bait / opinion / ads / paywalled pages,
// groups headlines that describe the same story, and writes the site into _site/.
//
// Run locally with:  npm run build

import { XMLParser } from 'fast-xml-parser';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '_site');

// ── Settings ────────────────────────────────────────────────
const KEEP_HOURS = 72;        // headlines older than this fall off the page
const TOP_HOURS = 24;         // "Top Stories" only looks at the last day
const TOP_MIN_SOURCES = 3;    // a Top Story must be reported by this many outlets
const TOP_MAX = 12;
const TOPIC_MAX = 12;         // headlines shown per topic
const SAME_STORY = 0.42;      // how alike two headlines must be to count as one story
const SITE_URL = (process.env.SITE_URL || '').replace(/\/?$/, '/');
const REPO = process.env.GITHUB_REPOSITORY || 'fractalated/JustNews';
const TOPICS_URL = process.env.TOPICS_URL || 'https://justnews-fetch.fractalated.workers.dev/topics';
const PAYWALL_CHECKS_PER_RUN = 150; // extra checks for stories outside your topics
const UA = 'Mozilla/5.0 (compatible; JustNews/1.0; personal news reader)';

// ── Small helpers ───────────────────────────────────────────
const now = Date.now();
const HOUR = 3600e3;

async function fetchText(url, ms = 15000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.5' },
    redirect: 'follow',
    signal: AbortSignal.timeout(ms),
  });
  const text = await res.text();
  return { status: res.status, ok: res.ok, text, url: res.url };
}

async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (i < list.length) {
      const idx = i++;
      try { out[idx] = await fn(list[idx], idx); } catch (e) { out[idx] = { error: e }; }
    }
  });
  await Promise.all(workers);
  return out;
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', mdash: '—', ndash: '–', hellip: '…', eacute: 'é', egrave: 'è', aacute: 'á', oacute: 'ó', iacute: 'í', uacute: 'ú', ntilde: 'ñ', ccedil: 'ç', uuml: 'ü', ouml: 'ö', auml: 'ä' };
function decode(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&([a-z]+);/gi, (m, n) => NAMED[n.toLowerCase()] ?? m);
}
function clean(v) {
  if (v == null) return '';
  if (typeof v === 'object') v = v['#text'] ?? v['@href'] ?? '';
  let s = String(v);
  for (let k = 0; k < 2; k++) s = decode(s.replace(/<[^>]*>/g, ' '));
  return s.replace(/\s+/g, ' ').trim();
}

const TRACKING = /^(utm_|at_|cmp|cmpid|ref|ref_|src|ns_|ito|ocid|taid|xid|traffic_source|mod|ftag|dicbo|fbclid|gclid|mc_)/i;
function cleanUrl(u) {
  try {
    const url = new URL(decode(u.trim()));
    url.hash = '';
    for (const k of [...url.searchParams.keys()]) if (TRACKING.test(k)) url.searchParams.delete(k);
    return url.toString();
  } catch { return null; }
}
function urlKey(u) {
  const url = new URL(u);
  return url.hostname.replace(/^www\./, '').replace(/^bbc\.co\.uk$/, 'bbc.com') + url.pathname.replace(/\/+$/, '') + (url.pathname.length < 3 ? url.search : '');
}

// ── Feed parsing ────────────────────────────────────────────
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', htmlEntities: true, trimValues: true, processEntities: { enabled: true, maxTotalExpansions: 1e6, maxExpandedLength: 1e8 } });
const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

function pickLink(it) {
  for (const l of asArray(it.link)) {
    if (typeof l === 'string' && /^https?:/.test(l.trim())) return l;
    if (l && typeof l === 'object') {
      if (l['@href'] && (!l['@rel'] || l['@rel'] === 'alternate')) return l['@href'];
      if (typeof l['#text'] === 'string' && /^https?:/.test(l['#text'])) return l['#text'];
    }
  }
  const g = it.guid;
  const gs = typeof g === 'object' ? g?.['#text'] : g;
  if (typeof gs === 'string' && /^https?:/.test(gs)) return gs;
  return null;
}

function parseFeed(xml, source) {
  const doc = parser.parse(xml);
  const raw = doc?.rss?.channel?.item ?? doc?.['rdf:RDF']?.item ?? doc?.feed?.entry ?? doc?.channel?.item;
  const items = [];
  for (const it of asArray(raw)) {
    const title = clean(it.title);
    const link = pickLink(it);
    const url = link && cleanUrl(link);
    if (!title || !url) continue;
    const dateStr = clean(it.pubDate ?? it['dc:date'] ?? it.published ?? it.updated ?? '');
    const t = Date.parse(dateStr);
    const desc = clean(it.description ?? it.summary ?? '').slice(0, 400);
    const cats = asArray(it.category).map((c) => clean(c?.['@term'] ?? c)).filter(Boolean).slice(0, 10);
    items.push({ title, url, key: urlKey(url), source, desc, cats, pub: Number.isFinite(t) ? t : null });
  }
  return items;
}

// ── Junk filter: clickbait, rage bait, opinion, ads, games ──
const JUNK_URL = /\/(opinions?|op-?eds?|commentary|editorials?|columns?|columnists?|perspectives?|letters|blogs?\/opinion|sponsored|partner-content|paid-content|brandstudio|deals|shopping|coupons|underscored|buying-guides?|video|videos|watch|podcasts?|live|live-news|liveblog|live-updates|quiz|quizzes|horoscopes?|games|puzzles|crossword|cartoons?|gallery|galleries|photos|slideshows?|pictures?|in-pictures|newsletters?|lottery|sounds|programmes|iplayer|image-article|apod)(\/|-|$)/i;

const JUNK_PREFIX = /^(opinion|op-ed|commentary|editorial|column|letters?|watch|video|listen|photos?|gallery|in pictures|quiz|podcast|sponsored|paid post|advertisement|deals?|review|my view|guest essay|perspective)\s*[:|–—-]/i;

const STRONG = [
  /\byou won'?t believe\b/i, /\bwhat happens next\b/i, /\bblow your mind\b/i, /\bmind[- ]blowing\b/i,
  /\bjaw[- ]dropping\b/i, /\b(goes|went|going) viral\b/i, /\bviral (video|post|clip|moment)\b/i,
  /\b(fans|internet|twitter|x users|social media|people) (react|reacts|are losing it|is losing it|erupts?|goes wild)\b/i,
  /\bone (weird|simple) trick\b/i, /\beveryone is talking\b/i, /\bmust[- ]see\b/i, /\bunhinged\b/i,
  /\bmeltdown\b/i, /\beviscerat\w*/i, /\bobliterat\w*/i, /\bclaps? back\b/i, /\bfires? back\b/i,
  /\blash(es|ed)? out\b/i, /\bmock(s|ed|ing)?\b/i, /\btroll(s|ed|ing)\b/i, /\bhumiliat\w*/i,
  /\bsavage(ly)?\b/i, /\bscathing\b/i, /\bfum(es|ing)\b/i, /\blivid\b/i, /\boutrag(e|ed|eous)\b/i,
  /\bsparks? (fury|outrage|backlash|uproar)\b/i, /\bgoes off on\b/i, /\btears into\b/i, /\bsnaps at\b/i,
  /\bdunks? on\b/i, /\brants?\b/i, /\btirade\b/i, /\bfreak(s|ed)? out\b/i, /\btorch(es|ed)\b(?! relay)/i,
  /\b(winning numbers|horoscope|wordle|crossword|connections hints|sudoku|zodiac)\b/i,
  /\b(best .{1,40} (deals|to buy)|deals? (on|for) |\d+% off|coupon|promo code|gift guide|black friday|cyber monday|prime day)\b/i,
  /^\d+ (things|reasons|ways|signs|times|photos|pictures|celebrities|facts|secrets|tips|tricks|mistakes|questions|best|worst)\b/i,
  /!/,
];
const WEAK = [
  /\?\s*$/, /\bhere'?s (why|what|how|the)\b/i, /\bthis is (why|what|how)\b/i, /\bthe (one|only) thing\b/i,
  /\bslam(s|med)?\b/i, /\bblast(s|ed)?\b(?! off)/i, /\brips?\b/i, /\bripped\b/i, /\bbrutal(ly)?\b/i, /\bstunning\b/i,
  /\bshock(ing|ed)\b/i, /\bbombshell\b/i, /\bdevastating\b/i, /\bchilling\b/i, /\bhorrifying\b/i,
  /\bterrifying\b/i, /\bbacklash\b/i, /\bfurious\b/i, /\bfury\b/i, /\bdestroy(s|ed)\b/i, /\bepic\b/i,
  /\binsane\b/i, /\bdisgust\w*/i, /\bdisgrace\w*/i, /\bcalls? out\b/i, /\bhits? back\b/i,
  /\bshameful\b/i, /\bembarrass\w*/i, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u,
];
const ACRONYMS = new Set('NASA NATO FEMA OSHA NOAA USDA EPA FBI CIA NSA IRS FDA CDC NIH SCOTUS COVID OPEC ASEAN BRICS UNESCO UNICEF NCAA NASCAR AIDS HIV MAGA DOGE GOP SNAP WIC HUD ICE TSA FAFSA SpaceX OpenAI NVIDIA CERN JWST SAT ACT LGBTQ DACA ATF DEA DHS DOJ DOD DOT DOE IMF WHO UNHCR'.split(' '));

function junkReason(item) {
  if (JUNK_URL.test(new URL(item.url).pathname)) return 'section';
  if (JUNK_PREFIX.test(item.title)) return 'label';
  if (item.cats.some((c) => /^(opinion|commentary|op-?ed|editorial|sponsored|deals|shopping)$/i.test(c))) return 'category';
  for (const re of STRONG) if (re.test(item.title)) return 'bait';
  const shouty = item.title.match(/\b[A-Z]{5,}\b/g)?.filter((w) => !ACRONYMS.has(w)) ?? [];
  if (shouty.length) return 'caps';
  if (baitScore(item.title) >= 2) return 'bait';
  return null;
}
function baitScore(title) { return WEAK.reduce((n, re) => n + (re.test(title) ? 1 : 0), 0); }

// ── Topics ──────────────────────────────────────────────────
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function termRegex(term) {
  const words = term.trim().split(/\s+/).map(escapeRe).join('\\s+');
  const caseSensitive = /^[A-Z0-9]{2,5}$/.test(term.trim()); // short acronyms like AI, FDA
  return new RegExp(`(?<![\\w-])${words}(s|es|'s|’s)?(?![\\w-])`, caseSensitive ? '' : 'i');
}
// Topics are saved from the Topics page into the JustNews Worker. If it can't
// be reached, fall back to topics.txt in this repo.
function parseTopic({ name, words }) {
  const any = [], none = [];
  for (const p of [name, ...words]) {
    if (p.startsWith('-')) { if (p.length > 1) none.push(termRegex(p.slice(1))); continue; }
    any.push(p.split(/\s*\+\s*/).filter(Boolean).map(termRegex)); // all of these must match
  }
  return { name, any, none };
}
async function readTopics() {
  try {
    const r = await fetchText(TOPICS_URL);
    const data = JSON.parse(r.text);
    if (r.ok && Array.isArray(data.topics)) return data.topics;
  } catch {}
  console.warn('  ! Could not read topics from the Worker; using topics.txt');
  const text = await fs.readFile(path.join(ROOT, 'topics.txt'), 'utf8');
  const list = [];
  for (let line of text.split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith('#')) continue;
    const colon = line.indexOf(':');
    if (colon < 0) { list.push({ name: line, words: [] }); continue; }
    list.push({ name: line.slice(0, colon).trim(), words: line.slice(colon + 1).split(',').map((s) => s.trim()).filter(Boolean) });
  }
  return list;
}
function matchesTopic(item, topic) {
  const hay = item.title + ' \n ' + item.desc;
  if (topic.none.some((re) => re.test(hay))) return false;
  return topic.any.some((group) => group.every((re) => re.test(hay)));
}

// ── Grouping headlines into stories ─────────────────────────
const STOP = new Set('a an the and or but of to in on at for from by with as is are was were be been being has have had it its this that these those after before over under into about amid against says say said new news report reports up out more than why how what who when where will would could can may might not no just also first last year years day days week weeks us u.s video live update updates latest via per his her their our your they he she we you i'.split(' '));
function tokens(item) {
  const words = (item.title + ' ' + item.title + ' ' + item.desc.slice(0, 200)).toLowerCase()
    .replace(/[’']s\b/g, '').replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/);
  const tf = new Map();
  for (let w of words) {
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue;
    if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
    tf.set(w, (tf.get(w) || 0) + 1);
  }
  return tf;
}
function cluster(items) {
  const df = new Map();
  const tfs = items.map((it) => { const tf = tokens(it); for (const w of tf.keys()) df.set(w, (df.get(w) || 0) + 1); return tf; });
  const N = items.length;
  const vecs = tfs.map((tf) => {
    const v = new Map(); let norm = 0;
    for (const [w, c] of tf) { const x = c * Math.log(1 + N / df.get(w)); v.set(w, x); norm += x * x; }
    return { v, norm: Math.sqrt(norm) || 1 };
  });
  const cos = (a, b) => {
    const [s, l] = a.v.size < b.v.size ? [a, b] : [b, a];
    let dot = 0; for (const [w, x] of s.v) { const y = l.v.get(w); if (y) dot += x * y; }
    return dot / (a.norm * b.norm);
  };
  const order = items.map((_, i) => i).sort((a, b) => items[b].time - items[a].time);
  const groups = [];
  for (const i of order) {
    let best = null, bestSim = SAME_STORY;
    for (const g of groups) {
      if (Math.abs(items[g.members[0]].time - items[i].time) > 48 * HOUR) continue;
      for (const m of g.members) { const s = cos(vecs[i], vecs[m]); if (s > bestSim) { bestSim = s; best = g; } }
    }
    if (best) best.members.push(i); else groups.push({ members: [i] });
  }
  return groups.map((g) => g.members.map((i) => items[i]));
}

// ── Paywall check (only for headlines we are about to show) ─
const PAYWALL_TEXT = /(subscribe to (continue|keep) reading|to continue reading,? (please )?(subscribe|log ?in|sign ?in|register)|this (article|story) is (only )?(available|reserved|exclusive) (to|for) (paid )?(subscribers|members)|subscriber[- ]only (article|content|story)|unlock this article)/i;
async function checkArticle(item, checked) {
  const prev = checked[item.key];
  if (prev && prev !== 'unknown') return prev;
  let verdict = 'unknown';
  try {
    const r = await fetchText(item.url, 12000);
    if (r.status === 402) verdict = 'paid';
    else if (r.ok) {
      const html = r.text.slice(0, 2_000_000);
      if (/"isAccessibleForFree"\s*:\s*"?false"?/i.test(html) || PAYWALL_TEXT.test(html)) verdict = 'paid';
      else verdict = 'free';
    }
  } catch { /* timeouts etc. stay unknown */ }
  checked[item.key] = verdict;
  return verdict;
}

// ── Main ────────────────────────────────────────────────────
async function main() {
  const { sources } = JSON.parse(await fs.readFile(path.join(ROOT, 'sources.json'), 'utf8'));
  const topicList = await readTopics();
  const topics = topicList.map(parseTopic);

  // Earlier headlines (so stories stay on the page after they leave a feed).
  let prev = { items: [], checked: {} };
  if (SITE_URL !== '/') {
    try { const r = await fetchText(SITE_URL + 'state.json'); if (r.ok) prev = JSON.parse(r.text); } catch {}
  }
  try { if (!prev.items.length) prev = JSON.parse(await fs.readFile(path.join(OUT, 'state.json'), 'utf8')); } catch {}
  const checked = Object.fromEntries(Object.entries(prev.checked || {}).filter(([k]) => prev.items.some((i) => i.key === k)));

  const jobs = sources.flatMap((s) => s.feeds.map((f) => ({ source: s.name, feed: f })));
  const results = await mapLimit(jobs, 8, async (j) => {
    const r = await fetchText(j.feed);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return parseFeed(r.text, j.source);
  });
  const fresh = [];
  results.forEach((r, i) => {
    if (r?.error) console.warn(`  ! ${jobs[i].source}: ${jobs[i].feed} — ${r.error.message}`);
    else fresh.push(...r);
  });
  console.log(`Fetched ${fresh.length} headlines from ${jobs.length} feeds.`);

  // Merge with earlier items, keep the first time we saw each one.
  const byKey = new Map();
  for (const it of prev.items || []) byKey.set(it.key, it);
  for (const it of fresh) {
    const old = byKey.get(it.key);
    byKey.set(it.key, { ...it, seen: old?.seen ?? now });
  }
  let items = [...byKey.values()].map((it) => {
    // Trust the publish date when there is one (some feeds re-list years-old
    // articles); otherwise use the first time this headline was seen.
    const pubOk = it.pub && it.pub < now + HOUR;
    return { ...it, time: pubOk ? it.pub : it.seen };
  }).filter((it) => it.time > now - KEEP_HOURS * HOUR);

  const dropped = {};
  const kept = items.filter((it) => {
    const why = junkReason(it);
    if (why) { dropped[why] = (dropped[why] || 0) + 1; return false; }
    return checked[it.key] !== 'paid';
  });
  console.log(`Kept ${kept.length}; filtered out:`, dropped);

  const stories = cluster(kept);

  const pickStories = () => {
    const live = stories.map((m) => m.filter((it) => checked[it.key] !== 'paid')).filter((m) => m.length);
    const newest = (m) => Math.max(...m.map((it) => it.time));
    const nSources = (m) => new Set(m.map((it) => it.source)).size;
    const top = live
      .filter((m) => nSources(m) >= TOP_MIN_SOURCES && newest(m) > now - TOP_HOURS * HOUR)
      .sort((a, b) => nSources(b) - nSources(a) || newest(b) - newest(a))
      .slice(0, TOP_MAX);
    const byTopic = topics.map((t) => ({
      name: t.name,
      stories: live.filter((m) => m.some((it) => matchesTopic(it, t)))
        .sort((a, b) => newest(b) - newest(a)).slice(0, TOPIC_MAX),
    }));
    return { top, byTopic };
  };

  // Check the articles we are about to show for paywalls, then pick again.
  for (let round = 0; round < 2; round++) {
    const { top, byTopic } = pickStories();
    const shown = [...new Set([...top, ...byTopic.flatMap((t) => t.stories)].flat())];
    const todo = shown.filter((it) => !checked[it.key] || checked[it.key] === 'unknown');
    console.log(`Checking ${todo.length} articles for paywalls…`);
    await mapLimit(todo, 8, (it) => checkArticle(it, checked));
  }
  // Also check other stories, newest first, so a newly added topic is clean too.
  const rest = stories.flat().filter((it) => !checked[it.key]).sort((a, b) => b.time - a.time).slice(0, PAYWALL_CHECKS_PER_RUN);
  console.log(`Checking ${rest.length} more articles for paywalls…`);
  await mapLimit(rest, 8, (it) => checkArticle(it, checked));
  const { top } = pickStories();
  console.log(`Paywalled: ${Object.values(checked).filter((v) => v === 'paid').length}`);

  const toStory = (members) => {
    const sorted = [...members].sort((a, b) => baitScore(a.title) - baitScore(b.title) || b.time - a.time);
    const lead = sorted[0];
    const seen = new Set([lead.source]);
    const others = [];
    for (const it of sorted.slice(1)) if (!seen.has(it.source)) { seen.add(it.source); others.push({ source: it.source, url: it.url, title: it.title }); }
    return { title: lead.title, url: lead.url, source: lead.source, time: new Date(Math.max(...members.map((m) => m.time))).toISOString(), others };
  };
  // Every story, with the text the page uses to match it to your topics.
  const allStories = stories
    .map((m) => m.filter((it) => checked[it.key] !== 'paid')).filter((m) => m.length)
    .map((m) => ({ ...toStory(m), m: m.slice(0, 6).map((it) => it.title + ' ' + it.desc.slice(0, 200)).join(' \n ') }))
    .sort((a, b) => b.time.localeCompare(a.time));

  const news = {
    updated: new Date(now).toISOString(),
    sources: sources.map((s) => s.name),
    keepHours: KEEP_HOURS,
    perTopic: TOPIC_MAX,
    topicList,
    top: top.map(toStory),
    stories: allStories,
  };

  await fs.rm(OUT, { recursive: true, force: true });
  await fs.cp(path.join(ROOT, 'public'), OUT, { recursive: true });
  // Stamp script and style links with the version, so browsers load fresh
  // copies after each change instead of ones saved from an earlier visit.
  const version = (process.env.GITHUB_SHA || String(now)).slice(0, 8);
  for (const page of ['index.html', 'reader.html', 'topics.html']) {
    const file = path.join(OUT, page);
    const html = await fs.readFile(file, 'utf8');
    await fs.writeFile(file, html.replace(/((?:src|href)="(?:vendor\/)?[\w.-]+\.(?:js|css))"/g, `$1?v=${version}"`));
  }
  await fs.writeFile(path.join(OUT, 'news.json'), JSON.stringify(news));
  const keepItems = items.map(({ time, ...rest }) => rest);
  await fs.writeFile(path.join(OUT, 'state.json'), JSON.stringify({ items: keepItems, checked }));
  console.log(`Wrote ${news.top.length} top stories and ${news.stories.length} stories; topics: ${topicList.map((t) => t.name).join(', ')}.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
