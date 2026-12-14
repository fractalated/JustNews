// Shared by the headline page and the Topics page: loading, saving and
// matching your topics. Topics are kept by the JustNews Cloudflare Worker,
// so they're the same on every computer you use.
window.JustNewsTopics = (function () {
  const API = 'https://justnews-fetch.fractalated.workers.dev/topics';
  const LOCAL = 'justnews.topics';      // last list saved from this browser
  const PASS = 'justnews.passphrase';   // remembered on this browser only

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function termRegex(term) {
    const words = term.trim().split(/\s+/).map(escapeRe).join('\\s+');
    const caseSensitive = /^[A-Z0-9]{2,5}$/.test(term.trim()); // short acronyms like AI, FDA
    return new RegExp('(?<![\\w-])' + words + "(s|es|'s|’s)?(?![\\w-])", caseSensitive ? '' : 'i');
  }
  function compile(topic) {
    const any = [], none = [];
    for (const p of [topic.name, ...(topic.words || [])]) {
      if (p.startsWith('-')) { if (p.length > 1) none.push(termRegex(p.slice(1))); continue; }
      any.push(p.split(/\s*\+\s*/).filter(Boolean).map(termRegex));
    }
    return (text) => !none.some((re) => re.test(text)) && any.some((g) => g.every((re) => re.test(text)));
  }

  function readLocal() {
    try { return JSON.parse(localStorage.getItem(LOCAL)) || null; } catch { return null; }
  }

  // Newest of: what the Worker has, and what this browser last saved
  // (the Worker's copy can take up to a minute to catch up everywhere).
  async function load(fallback) {
    let remote = null;
    try {
      const r = await fetch(API, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (r.ok) remote = await r.json();
    } catch {}
    const local = readLocal();
    const pickLocal = local && (!remote?.updated || local.updated > remote.updated);
    const chosen = pickLocal ? local : remote;
    if (chosen && Array.isArray(chosen.topics)) return chosen.topics;
    return fallback || [];
  }

  async function save(topics, passphrase) {
    const r = await fetch(API, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + passphrase },
      body: JSON.stringify({ topics }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error(data.error || 'Could not save.');
      err.status = r.status;
      throw err;
    }
    localStorage.setItem(LOCAL, JSON.stringify(data));
    return data.topics;
  }

  return {
    load, save, compile,
    getPassphrase: () => localStorage.getItem(PASS) || '',
    setPassphrase: (p) => (p ? localStorage.setItem(PASS, p) : localStorage.removeItem(PASS)),
  };
})();
