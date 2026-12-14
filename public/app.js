// Draws the headline page from news.json (rebuilt every hour by GitHub Actions).
(function () {
  const main = document.getElementById('news');
  const tpl = document.getElementById('story-tpl');
  let lastUpdated = null;

  function ago(iso) {
    const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
    if (mins < 60) return mins <= 1 ? 'just now' : mins + 'm ago';
    const h = Math.round(mins / 60);
    if (h < 24) return h + 'h ago';
    return Math.round(h / 24) + 'd ago';
  }

  // Each link also carries the other outlets' versions of the story, so the
  // reader can show one of those if this outlet's page won't load.
  function readerLink(url, source, story) {
    let href = 'reader.html?u=' + encodeURIComponent(url) + '&s=' + encodeURIComponent(source);
    if (story) {
      const all = [{ source: story.source, url: story.url }, ...story.others];
      for (const o of all.filter((o) => o.url !== url).slice(0, 3)) href += '&a=' + encodeURIComponent(o.source + '|' + o.url);
    }
    return href;
  }

  function storyEl(s) {
    const li = tpl.content.firstElementChild.cloneNode(true);
    const a = li.querySelector('.headline');
    a.textContent = s.title;
    a.href = readerLink(s.url, s.source, s);
    const meta = li.querySelector('.meta');
    meta.textContent = s.source + ' · ' + ago(s.time);
    if (s.others.length) {
      const btn = document.createElement('button');
      btn.className = 'more';
      btn.type = 'button';
      btn.textContent = '+' + s.others.length;
      btn.title = 'Also reported by ' + s.others.map((o) => o.source).join(', ');
      btn.setAttribute('aria-expanded', 'false');
      const ul = document.createElement('ul');
      ul.className = 'alts';
      ul.hidden = true;
      for (const o of s.others) {
        const oli = document.createElement('li');
        const oa = document.createElement('a');
        oa.href = readerLink(o.url, o.source, s);
        oa.target = '_blank';
        oa.rel = 'noopener';
        oa.textContent = o.title;
        const os = document.createElement('span');
        os.className = 'meta';
        os.textContent = o.source;
        oli.append(oa, ' ', os);
        ul.append(oli);
      }
      btn.addEventListener('click', () => {
        ul.hidden = !ul.hidden;
        btn.setAttribute('aria-expanded', String(!ul.hidden));
      });
      meta.after(' ', btn);
      li.append(ul);
    }
    return li;
  }

  function section(title, stories, note, cls) {
    const sec = document.createElement('section');
    if (cls) sec.className = cls;
    const h = document.createElement('h2');
    h.textContent = title;
    sec.append(h);
    if (note) {
      const p = document.createElement('p');
      p.className = 'note';
      p.textContent = note;
      sec.append(p);
    }
    if (stories.length) {
      const ul = document.createElement('ul');
      stories.forEach((s) => ul.append(storyEl(s)));
      sec.append(ul);
    } else {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = 'Nothing new in the last three days.';
      sec.append(p);
    }
    return sec;
  }

  function render(data, topics) {
    main.replaceChildren();
    if (data.top.length) main.append(section('Top Stories', data.top, 'Reported by three or more separate newsrooms today', 'top'));
    const cols = document.createElement('div');
    cols.className = 'topics';
    for (const t of topics) {
      const matches = JustNewsTopics.compile(t);
      cols.append(section(t.name, data.stories.filter((s) => matches(s.m)).slice(0, data.perTopic || 12)));
    }
    main.append(cols);
    if (!topics.length) {
      const p = document.createElement('p');
      p.className = 'note';
      p.innerHTML = 'You aren’t following any topics yet. <a href="topics.html">Add some</a>.';
      main.append(p);
    }
    document.getElementById('sources').textContent = 'Sources: ' + data.sources.join(', ') + '.';
    lastUpdated = data.updated;
    showUpdated();
  }

  function showUpdated() {
    if (lastUpdated) document.getElementById('updated').textContent = 'Updated ' + ago(lastUpdated);
  }

  let shown = '';
  async function load() {
    try {
      const res = await fetch('news.json?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      const topics = await JustNewsTopics.load(data.topicList);
      const key = data.updated + JSON.stringify(topics);
      if (key !== shown) { render(data, topics); shown = key; }
      else showUpdated();
    } catch (e) {
      if (!lastUpdated) document.getElementById('updated').textContent = 'Could not load the news. Try reloading.';
    }
  }

  load();
  // Check for a fresh edition every 10 minutes while the page is open.
  setInterval(() => { if (!document.hidden) load(); }, 10 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
})();
