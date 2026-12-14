// The Topics page: list, add and remove topics.
(function () {
  const T = window.JustNewsTopics;
  const list = document.getElementById('list');
  const status = document.getElementById('status');
  const addForm = document.getElementById('add');
  const nameIn = document.getElementById('name');
  const wordsIn = document.getElementById('words');
  const preview = document.getElementById('preview');
  const passBox = document.getElementById('pass-box');
  const passForm = document.getElementById('pass');
  const passIn = document.getElementById('passphrase');

  let topics = [];
  let stories = [];
  let busy = false;

  const splitWords = (s) => s.split(',').map((w) => w.trim()).filter(Boolean);
  const countFor = (topic) => { const m = T.compile(topic); return stories.filter((s) => m(s.m)).length; };
  const plural = (n) => n + (n === 1 ? ' headline' : ' headlines');

  function say(text, { error = false, undo = null } = {}) {
    status.textContent = text;
    status.className = 'status-line' + (error ? ' error' : '');
    if (undo) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'link'; b.textContent = 'Undo';
      b.style.marginLeft = '10px';
      b.addEventListener('click', undo);
      status.append(b);
    }
  }

  function render() {
    list.replaceChildren();
    if (!topics.length) {
      const li = document.createElement('li');
      li.className = 'note';
      li.textContent = 'No topics yet. Add one below.';
      list.append(li);
      return;
    }
    topics.forEach((t, i) => {
      const li = document.createElement('li');
      const body = document.createElement('div');
      body.className = 'body';
      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = t.name;
      body.append(name);
      if (t.words.length) {
        const w = document.createElement('div');
        w.className = 'words';
        w.textContent = 'Also: ' + t.words.join(', ');
        body.append(w);
      }
      const count = document.createElement('span');
      count.className = 'count';
      if (stories.length) count.textContent = plural(countFor(t));
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'remove';
      rm.textContent = 'Remove';
      rm.setAttribute('aria-label', 'Remove ' + t.name);
      rm.addEventListener('click', () => remove(i));
      li.append(body, count, rm);
      list.append(li);
    });
  }

  // Ask for the passphrase on the page itself (only when this computer doesn't know it).
  function askPassphrase(message) {
    passBox.hidden = false;
    if (message) say(message, { error: true });
    passIn.value = '';
    passIn.focus();
    passBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return new Promise((resolve, reject) => {
      const done = () => { passBox.hidden = true; passForm.onsubmit = null; document.getElementById('pass-cancel').onclick = null; };
      passForm.onsubmit = (e) => { e.preventDefault(); const p = passIn.value; done(); resolve(p); };
      document.getElementById('pass-cancel').onclick = () => { done(); reject(new Error('cancelled')); };
    });
  }

  async function commit(previous, message, undoable) {
    busy = true;
    say('Saving…');
    try {
      let pass = T.getPassphrase() || await askPassphrase();
      for (let tries = 0; ; tries++) {
        try {
          topics = await T.save(topics, pass);
          T.setPassphrase(pass);
          break;
        } catch (e) {
          if (e.status === 401 && tries < 3) {
            T.setPassphrase('');
            pass = await askPassphrase('That passphrase didn’t work. Try again.');
            say('Saving…');
            continue;
          }
          throw e;
        }
      }
      render();
      say(message, undoable ? { undo: () => { const now = topics; topics = previous; render(); commit(now, 'Change undone.', false); } } : {});
    } catch (e) {
      topics = previous;
      render();
      say(e.message === 'cancelled' ? 'Not saved.' : 'Couldn’t save: ' + e.message, { error: e.message !== 'cancelled' });
    } finally {
      busy = false;
    }
  }

  function remove(i) {
    if (busy) return;
    const previous = topics.slice();
    const [gone] = topics.splice(i, 1);
    render();
    commit(previous, 'Removed “' + gone.name + '”.', true);
  }

  addForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return;
    const name = nameIn.value.replace(/[:,]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!name) return;
    if (topics.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
      say('You already follow “' + name + '”.', { error: true });
      return;
    }
    const previous = topics.slice();
    topics = [...topics, { name, words: splitWords(wordsIn.value) }];
    render();
    nameIn.value = ''; wordsIn.value = ''; preview.textContent = '';
    commit(previous, 'Added “' + name + '”.', true);
  });

  function updatePreview() {
    const name = nameIn.value.trim();
    if (!name || !stories.length) { preview.textContent = ''; return; }
    const n = countFor({ name, words: splitWords(wordsIn.value) });
    preview.textContent = n
      ? plural(n) + ' from the last three days match.'
      : 'No headlines from the last three days match yet. Other words might help.';
  }
  nameIn.addEventListener('input', updatePreview);
  wordsIn.addEventListener('input', updatePreview);

  (async () => {
    let fallback = [];
    try {
      const news = await (await fetch('news.json?t=' + Date.now(), { cache: 'no-store' })).json();
      stories = news.stories || [];
      fallback = news.topicList || [];
    } catch {}
    topics = (await T.load(fallback)).map((t) => ({ name: t.name, words: t.words || [] }));
    render();
  })();
})();
