const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function element() {
  return {
    innerHTML: '', className: '', attributes: {}, listeners: {},
    addEventListener(name, callback) { this.listeners[name] = callback; },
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
  assert.match(elements['#app'].innerHTML, /name="title"[^>]* required >/);
  state.auth.user.organizer = false;
  elements['#current-edition'].listeners.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(elements['#app'].innerHTML, /id="advance-phase"/);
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
