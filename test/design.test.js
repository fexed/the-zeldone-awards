const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function element() {
  return {
    innerHTML: '', className: '', attributes: {}, listeners: {},
    addEventListener(name, callback) { this.listeners[name] = callback; },
    querySelectorAll() { return []; },
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; }
  };
}
test('2025 archive contains the supplied results and does not change current picks', async () => {
  const elements = {
    '#app': element(), '#toast': element(), '#current-edition': element(), '#archive-edition': element()
  };
  const currentState = {
    phase: 'proposal',
    auth: { configured: true, user: { id: '1', name: 'Player', organizer: true } },
    categories: [{ id: 'game-of-the-year', name: 'Game of the Year', proposal: 'My game', vote: '' }]
  };
  const requests = [];
  const context = {
    document: {
      querySelector: selector => elements[selector],
      addEventListener() {}
    },
    location: { search: '' }, history: { replaceState() {} }, URLSearchParams,
    fetch: async (...args) => { requests.push(args); return { ok: true, json: async () => currentState }; },
    setTimeout, clearTimeout, console
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(elements['#app'].innerHTML, /My game/);
  assert.equal(requests.length, 1);
  elements['#archive-edition'].listeners.click();
  const html = elements['#app'].innerHTML;
  const expected = [
    ['Best Ongoing', 'Helldivers 2'], ['Best Mobile', null],
    ['Best Score &amp; Music', 'Clair Obscur Expedition 33'], ['Best Art Direction', 'Clair Obscur Expedition 33'],
    ['Best Movie', null], ['Best Narrative', 'Clair Obscur Expedition 33'],
    ['Best Audio Design', 'Clair Obscur Expedition 33'], ['Best Indie', 'Hollow Knight: Silksong'],
    ['Best Community Support', null], ['Best Multiplayer', 'Split Fiction'],
    ['Most Anticipated Game', 'Grand Theft Auto VI'], ['Content Creator of the Year', 'MoistCr1TiKaL'],
    ['Best Debut Indie', 'Clair Obscur Expedition 33'], ['Best RPG', null],
    ['Best Action adventure', 'Hollow Knight Silksong'], ['Best Action', null],
    ['Best Fighting Game', '2XKO'], ['Best Accessibility', null],
    ['Best Family Game', 'Split Fiction'], ['Best Simulation', null],
    ['Best Sports/Racing Game', 'Mario Kart World'], ['Best eSports Team', 'T2'],
    ['Best Game Direction', 'Clair Obscur Expedition 33'], ['Best eSports Game', 'League of Legends'],
    ['Best Performance', 'Ben Starr (Verso, Clair Obscur Expedition 33)'], ['Game of the Year', 'Clair Obscur Expedition 33']
  ];
  assert.equal((html.match(/class="archive-row"/g) || []).length, expected.length);
  for (const [category, winner] of expected) {
    assert.ok(html.includes(`<span>${category}</span><strong class="${winner ? '' : 'no-winner'}">${winner || 'No winner'}</strong>`), category);
  }
  assert.equal(requests.length, 1, 'opening the archive does not send a request');
  assert.equal(elements['#archive-edition'].attributes['aria-current'], 'page');
  elements['#current-edition'].listeners.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(elements['#app'].innerHTML, /My game/);
  assert.equal(requests.length, 2);
  assert.equal(requests[1][1].method, undefined, 'returning to current edition only reads state');
  assert.equal(elements['#current-edition'].attributes['aria-current'], 'page');
});

test('only organizers see phase and presentation controls', async () => {
  const elements = {
    '#app': element(), '#toast': element(), '#current-edition': element(), '#archive-edition': element()
  };
  const state = {
    phase: 'proposal', auth: { configured: true, user: { id: '1', name: 'Organizer', organizer: true } },
    categories: [{ id: 'game-of-the-year', name: 'Game of the Year', proposal: '', vote: '', candidates: [] }]
  };
  const context = {
    document: { querySelector: selector => elements[selector], addEventListener() {} },
    location: { search: '' }, history: { replaceState() {} }, URLSearchParams,
    fetch: async () => ({ ok: true, json: async () => state }),
    setTimeout, clearTimeout, console
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(elements['#app'].innerHTML, /id="advance-phase"/);
  assert.match(elements['#app'].innerHTML, /id="manage-nominees"/);
  assert.match(elements['#app'].innerHTML, /name="title"[^>]* required >/);
  state.auth.user.organizer = false;
  elements['#current-edition'].listeners.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(elements['#app'].innerHTML, /id="advance-phase"/);
  assert.doesNotMatch(elements['#app'].innerHTML, /id="manage-nominees"/);
  state.phase = 'presentation';
  elements['#current-edition'].listeners.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(elements['#app'].innerHTML, /id="start-show"/);
  state.auth.user = null;
  elements['#current-edition'].listeners.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(elements['#app'].innerHTML, /id="start-show"/);
  state.auth.user = { id: '1', name: 'Organizer', organizer: true };
  elements['#current-edition'].listeners.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(elements['#app'].innerHTML, /id="start-show"/);
});

test('voting uses accessible nominee cards and organizer review hides results', async () => {
  const elements = {
    '#app': element(), '#toast': element(), '#current-edition': element(), '#archive-edition': element()
  };
  const state = {
    phase: 'vote', auth: { configured: true, user: { id: '1', name: 'Organizer', organizer: true } },
    categories: [{
      id: 'retrogame', name: 'Best Retrogame', proposal: '', vote: 'Game A', candidates: ['Game A', 'Game B'],
      coverOverrides: { 'Game A': 456, 'Game B': 'https://images.example.com/game.webp?size=large' }
    }]
  };
  const review = {
    phase: 'vote', totalVoters: 2, categories: [{
      id: 'retrogame', name: 'Best Retrogame', candidates: ['Game A', 'Game B'], totalVotes: 3,
      coverOverrides: { 'Game A': 456, 'Game B': 'https://images.example.com/game.webp?size=large' }
    }]
  };
  const requests = [];
  const context = vm.createContext({
    document: { querySelector: selector => elements[selector], addEventListener() {} },
    location: { search: '' }, history: { replaceState() {} }, URLSearchParams,
    fetch: async url => {
      requests.push(url);
      return { ok: true, json: async () => url === '/api/nominees' ? review : url.startsWith('/api/cover')
        ? { url: 'https://covers.example/game.jpg' } : state };
    },
    setTimeout: () => 1, clearTimeout() {}, console
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  const html = elements['#app'].innerHTML;
  assert.doesNotMatch(html, /<select/);
  assert.match(html, /type="radio" name="title" value="Game A" checked required/);
  assert.match(html, /type="radio" name="title" value="Game B"/);
  assert.match(html, /class="nominee-art " data-cover-title="Game A" data-cover-id="456"/);
  assert.match(html, /data-cover-title="Game B" data-cover-url="https:\/\/images\.example\.com\/game\.webp\?size=large"/);
  await vm.runInContext('openNomineeReview()', context);
  const reviewHtml = elements['#app'].innerHTML;
  assert.match(reviewHtml, /Review nominees/);
  assert.match(reviewHtml, /Total unique voters: 2/);
  assert.ok(reviewHtml.indexOf('Total unique voters: 2') < reviewHtml.indexOf('Total votes: 3'));
  assert.match(reviewHtml, /<p class="category-vote-total">Total votes: 3<\/p>/);
  assert.match(reviewHtml, /class="nominee-add" data-category="retrogame"/);
  assert.match(reviewHtml, /aria-label="Add nominee in Best Retrogame" required/);
  assert.match(reviewHtml, /value="Game A"/);
  assert.match(reviewHtml, /class="outline remove-nominee"/);
  assert.match(reviewHtml, /class="nominee-art review-cover" data-cover-title="Game A" data-cover-id="456"/);
  assert.match(reviewHtml, /name="identifier" value="456" placeholder="Steam ID or direct HTTPS image URL"/);
  assert.match(reviewHtml, /value="https:\/\/images\.example\.com\/game\.webp\?size=large"/);
  assert.match(reviewHtml, />Set cover<\/button>/);
  assert.match(reviewHtml, />Use automatic<\/button>/);
  assert.match(reviewHtml, /class="cover-placeholder"/);
  assert.doesNotMatch(reviewHtml, /percentage|winner|votes cast/i);

  const preview = {
    dataset: { coverTitle: 'Game A' }, isConnected: true, innerHTML: '',
    classList: { add(name) { this[name] = true; }, remove(name) { this[name] = false; } }
  };
  const form = { querySelector: () => preview };
  context.testInput = { value: 'Game B', closest: () => form };
  await vm.runInContext('updateReviewCover(testInput)', context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(preview.dataset.coverTitle, 'Game B');
  assert.match(preview.innerHTML, /https:\/\/covers\.example\/game\.jpg/);
  assert.ok(requests.includes('/api/cover?title=Game%20B'));

  context.directPreview = {
    dataset: { coverTitle: 'Game B', coverUrl: 'https://images.example.com/game.webp?size=large' },
    isConnected: true, innerHTML: '', classList: { add() {} }
  };
  await vm.runInContext('loadCover(directPreview)', context);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(context.directPreview.innerHTML, /src="https:\/\/images\.example\.com\/game\.webp\?size=large"/);
  assert.match(context.directPreview.innerHTML, /onerror=/);
});

test('nominee review adds a candidate and locks additions during presentation', async () => {
  const app = element();
  const elements = {
    '#app': app, '#toast': element(), '#current-edition': element(), '#archive-edition': element()
  };
  const state = {
    phase: 'vote', auth: { configured: true, user: { id: '1', name: 'Organizer', organizer: true } },
    categories: [{ id: 'retrogame', name: 'Best Retrogame', proposal: '', vote: '', candidates: [] }]
  };
  const review = { phase: 'vote', categories: [{ id: 'retrogame', name: 'Best Retrogame', candidates: [] }] };
  const writes = [];
  const context = vm.createContext({
    document: { querySelector: selector => elements[selector], addEventListener() {} },
    location: { search: '' }, history: { replaceState() {} }, URLSearchParams,
    FormData: class { constructor(form) { this.form = form; } get(name) { return this.form.values[name]; } },
    fetch: async (url, options) => {
      if (options?.method === 'POST') writes.push({ url, body: JSON.parse(options.body) });
      return { ok: true, json: async () => url === '/api/nominees' ? review : state };
    },
    setTimeout: () => 1, clearTimeout() {}, console
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  await vm.runInContext('openNomineeReview()', context);
  assert.match(app.innerHTML, /No nominees yet/);
  const form = {
    classList: { contains: name => name === 'nominee-add' },
    dataset: { category: 'retrogame' }, values: { title: 'New nominee' }
  };
  app.listeners.submit({ target: form, preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, [{
    url: '/api/nominee', body: { category: 'retrogame', title: 'New nominee', action: 'add' }
  }]);
  review.phase = 'presentation';
  await vm.runInContext('openNomineeReview()', context);
  assert.match(app.innerHTML, /aria-label="Add nominee in Best Retrogame" required disabled/);
  assert.match(app.innerHTML, /<button class="outline" disabled>Add nominee<\/button>/);
});

test('nominee review confirms and submits a merge only during voting', async () => {
  const app = element();
  const elements = {
    '#app': app, '#toast': element(), '#current-edition': element(), '#archive-edition': element()
  };
  const state = {
    phase: 'vote', auth: { configured: true, user: { id: '1', name: 'Organizer', organizer: true } },
    categories: [{ id: 'retrogame', name: 'Best Retrogame', proposal: '', vote: '', candidates: ['A', 'B'] }]
  };
  const review = { phase: 'vote', categories: [{ id: 'retrogame', name: 'Best Retrogame', candidates: ['A', 'B'] }] };
  const writes = [];
  let confirmed = false;
  const context = vm.createContext({
    document: { querySelector: selector => elements[selector], addEventListener() {} },
    location: { search: '' }, history: { replaceState() {} }, URLSearchParams,
    confirm: () => confirmed,
    FormData: class { constructor(form) { this.form = form; } get(name) { return this.form.values[name]; } },
    fetch: async (url, options) => {
      if (options?.method === 'POST') writes.push({ url, body: JSON.parse(options.body) });
      return { ok: true, json: async () => url === '/api/nominees' ? review : state };
    },
    setTimeout: () => 1, clearTimeout() {}, console
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  await vm.runInContext('openNomineeReview()', context);
  assert.match(app.innerHTML, /aria-label="Merge A into" required><option value="">Choose nominee<\/option><option value="B">B<\/option>/);
  const form = {
    classList: { contains: name => name === 'nominee-merge' },
    dataset: { category: 'retrogame', title: 'A' }, values: { destination: 'B' }
  };
  app.listeners.submit({ target: form, preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes.length, 0);
  confirmed = true;
  app.listeners.submit({ target: form, preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, [{ url: '/api/nominee', body: { category: 'retrogame', title: 'A', destination: 'B', action: 'merge' } }]);
  for (const phase of ['proposal', 'presentation']) {
    review.phase = phase;
    await vm.runInContext('openNomineeReview()', context);
    assert.doesNotMatch(app.innerHTML, /class="nominee-merge"/);
  }
});

test('nominee cover controls save a Steam ID or reset to automatic lookup', async () => {
  const app = element();
  const elements = {
    '#app': app, '#toast': element(), '#current-edition': element(), '#archive-edition': element()
  };
  const state = {
    phase: 'vote', auth: { configured: true, user: { id: '1', name: 'Organizer', organizer: true } },
    categories: [{ id: 'retrogame', name: 'Best Retrogame', proposal: '', vote: '', candidates: ['Game A'] }]
  };
  const review = { phase: 'vote', categories: [{ id: 'retrogame', name: 'Best Retrogame', candidates: ['Game A'] }] };
  const writes = [];
  const context = vm.createContext({
    document: { querySelector: selector => elements[selector], addEventListener() {} },
    location: { search: '' }, history: { replaceState() {} }, URLSearchParams,
    FormData: class { constructor(form) { this.form = form; } get(name) { return this.form.values[name]; } },
    fetch: async (url, options) => {
      if (options?.method === 'POST') writes.push({ url, body: JSON.parse(options.body) });
      return { ok: true, json: async () => url === '/api/nominees' ? review : { coverId: 321, url: 'https://covers.example/game.jpg' } };
    },
    setTimeout: () => 1, clearTimeout() {}, console
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  const form = {
    classList: { contains: name => name === 'nominee-cover-form' },
    dataset: { category: 'retrogame', title: 'Game A' }, values: { identifier: '321' }
  };
  app.listeners.submit({ target: form, preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes[0], {
    url: '/api/nominee-cover',
    body: { category: 'retrogame', title: 'Game A', action: 'set', identifier: '321' }
  });
  const reset = {
    id: '', classList: { contains: name => name === 'clear-cover' },
    closest: selector => selector === '.nominee-cover-form' ? form : null
  };
  app.listeners.click({ target: { closest: () => reset } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes[1], {
    url: '/api/nominee-cover',
    body: { category: 'retrogame', title: 'Game A', action: 'clear' }
  });
});

test('presentation reveals Game of the Year last, including when navigating back', async () => {
  const elements = {
    '#app': element(), '#toast': element(), '#current-edition': element(), '#archive-edition': element()
  };
  const state = {
    phase: 'presentation', auth: { configured: true, user: { id: '1', name: 'Organizer', organizer: true } },
    categories: [
      { id: 'game-of-the-year', name: 'Game of the Year' },
      { id: 'narrative', name: 'Best Narrative' },
      { id: 'roguelike', name: 'Best Roguelike' },
      { id: 'speedrun', name: 'Best Speedrun' },
      { id: 'streamer', name: 'Best Streamer' },
      { id: 'retrogame', name: 'Best Retrogame' }
    ]
  };
  const calls = [];
  const context = vm.createContext({
    document: { querySelector: selector => elements[selector], addEventListener() {} },
    location: { search: '' }, history: { replaceState() {} }, URLSearchParams,
    fetch: async (url, options) => {
      if (url === '/api/state') return { ok: true, json: async () => state };
      const request = JSON.parse(options.body);
      calls.push(request);
      return { ok: true, json: async () => ({ candidates: [], finalists: [], winners: [], results: [] }) };
    },
    setTimeout, clearTimeout, console
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  await vm.runInContext('showStage(0, 0)', context);
  for (let i = 0; i < 17; i++) await vm.runInContext('advance()', context);
  assert.deepEqual(calls.filter(call => call.stage === 'candidates').map(call => call.category),
    ['narrative', 'roguelike', 'speedrun', 'streamer', 'retrogame', 'game-of-the-year']);
  assert.equal(calls.at(-1).category, 'game-of-the-year');
  assert.equal(calls.at(-1).stage, 'winner');
  await vm.runInContext('previous()', context);
  await vm.runInContext('previous()', context);
  await vm.runInContext('previous()', context);
  assert.equal(calls.at(-1).category, 'retrogame');
  assert.equal(calls.at(-1).stage, 'winner');
});

for (const phase of ['vote', 'proposal']) {
  test(`saving a ${phase} preserves other drafts and edits made while saving`, async () => {
    const app = element();
    const counter = element();
    const elements = {
      '#app': app, '#toast': element(), '#current-edition': element(), '#archive-edition': element(),
      '.section-counter strong': counter
    };
    const state = {
      phase, auth: { configured: true, user: { id: '1', name: 'Player', organizer: false } },
      categories: [
        { id: 'one', name: 'One', proposal: '', vote: '', candidates: ['First', 'Changed'] },
        { id: 'two', name: 'Two', proposal: '', vote: '', candidates: ['Second'] }
      ]
    };
    function form(id, value) {
      const input = { value };
      const button = { disabled: false, innerHTML: '', classList: { toggle(name, on) { this[name] = on; } } };
      return {
        dataset: { category: id }, isConnected: true, input, button,
        classList: { contains: name => name === 'pick-form' },
        elements: { namedItem: () => input }, querySelector: () => button
      };
    }
    const first = form('one', 'First');
    const second = form('two', 'Second');
    let finishSave;
    const requests = [];
    const context = vm.createContext({
      document: { querySelector: selector => elements[selector], addEventListener() {} },
      location: { search: '' }, history: { replaceState() {} }, URLSearchParams,
      FormData: class { constructor(form) { this.form = form; } get() { return this.form.input.value; } },
      fetch: async (url, options) => {
        requests.push({ url, options });
        if (url === '/api/state') return { ok: true, json: async () => state };
        const title = JSON.parse(options.body).title;
        return new Promise(resolve => { finishSave = () => resolve({ ok: true, json: async () => ({ title }) }); });
      },
      setTimeout: () => 1, clearTimeout() {}, console
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8'), context);
    await new Promise(resolve => setImmediate(resolve));
    const initialHtml = app.innerHTML;
    app.listeners.submit({ target: first, preventDefault() {} });
    assert.equal(first.button.disabled, true);
    first.input.value = 'Changed';
    app.listeners.change({ target: { closest: () => first } });
    finishSave();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(first.input.value, 'Changed');
    assert.equal(second.input.value, 'Second');
    assert.equal(app.innerHTML, initialHtml, 'saving does not redraw the other forms');
    assert.equal(first.button.disabled, false);
    assert.match(first.button.innerHTML, /^Save /);
    assert.equal(state.categories[0][phase === 'vote' ? 'vote' : 'proposal'], 'First');
    assert.equal(state.categories[1][phase === 'vote' ? 'vote' : 'proposal'], '');
    assert.equal(counter.innerHTML, '01<small> / 2</small>');
    assert.equal(requests.filter(request => request.url === '/api/state').length, 1);
    assert.equal(requests[1].url, phase === 'vote' ? '/api/vote' : '/api/proposal');
    app.listeners.submit({ target: second, preventDefault() {} });
    finishSave();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(first.input.value, 'Changed');
    assert.equal(state.categories[1][phase === 'vote' ? 'vote' : 'proposal'], 'Second');
    assert.equal(counter.innerHTML, '02<small> / 2</small>');
    assert.match(second.button.innerHTML, /^✓ Saved /);
  });
}
