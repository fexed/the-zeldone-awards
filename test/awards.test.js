const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { SignJWT } = require('jose');
const defaultNominees = require('../nominees-2026');

async function setup(t, options = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'zeldone-test-'));
  process.env.AWARDS_DATA_FILE = path.join(directory, 'awards.json');
  delete require.cache[require.resolve('../server')];
  const { createServer } = require('../server');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const otherKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const jwk = { ...publicKey.export({ format: 'jwk' }), alg: 'RS256', use: 'sig', kid: 'test-key' };
  const codes = new Map();
  const origin = 'http://localhost:3000';
  const providerFetch = async (url, options) => {
    if (url.endsWith('/.well-known/jwks.json')) return { ok: true, json: async () => ({ keys: [jwk] }) };
    assert.equal(url, 'https://oauth.telegram.org/token');
    const request = new URLSearchParams(options.body);
    const entry = codes.get(request.get('code'));
    assert.ok(entry);
    assert.equal(crypto.createHash('sha256').update(request.get('code_verifier')).digest('base64url'), entry.challenge);
    assert.equal(request.get('redirect_uri'), `${origin}/auth/telegram/callback`);
    if (entry.tokenFailure) return { ok: false, status: 401 };
    const now = Math.floor(Date.now() / 1000);
    const idClaim = entry.invalidId ? 'not-an-id' : entry.stringId ? String(entry.id) : entry.id;
    const jwt = await new SignJWT({ id: idClaim, name: entry.name, nonce: entry.badNonce ? 'wrong' : entry.nonce })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' }).setIssuer(entry.badIssuer ? 'https://other.example' : 'https://oauth.telegram.org')
      .setAudience(entry.badAudience ? 'wrong' : '12345').setSubject(`account-${entry.id}`).setIssuedAt(now)
      .setExpirationTime(entry.expired ? now - 60 : now + 600).sign(entry.badSignature ? otherKey : privateKey);
    return { ok: true, json: async () => ({ id_token: jwt }) };
  };
  const server = createServer({
    auth: { origin, clientId: '12345', clientSecret: 'test-secret', organizerIds: '1', fetch: providerFetch },
    coverFetch: options.coverFetch
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); fs.rmSync(directory, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function login(id, options = {}) {
    const start = await fetch(`${base}/auth/telegram`, { redirect: 'manual' });
    const url = new URL(start.headers.get('location'));
    assert.equal(url.origin, 'https://oauth.telegram.org');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    const cookie = start.headers.get('set-cookie').match(/zeldone_login=[^;]+/)[0];
    const code = crypto.randomUUID();
    codes.set(code, { id, name: `Player ${id}`, nonce: url.searchParams.get('nonce'), challenge: url.searchParams.get('code_challenge'), ...options });
    const state = options.badState ? 'wrong' : url.searchParams.get('state');
    const callback = await fetch(`${base}/auth/telegram/callback?code=${code}&state=${state}`, { redirect: 'manual', headers: { Cookie: cookie } });
    const setCookie = callback.headers.get('set-cookie') || '';
    return { location: callback.headers.get('location'), cookie: setCookie.match(/zeldone_session=[^;]+/)?.[0], loginCookie: cookie, state, code };
  }
  async function get(url, cookie) {
    const response = await fetch(base + url, { headers: cookie ? { Cookie: cookie } : {} });
    return { status: response.status, body: await response.json() };
  }
  async function post(url, body, cookie, requestOrigin = origin) {
    const headers = { 'Content-Type': 'application/json', Origin: requestOrigin };
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(base + url, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }
  return { base, login, get, post, directory };
}

test('Telegram identity controls nominations, votes and organizer access', async t => {
  const { base, login, get, post } = await setup(t);
  const category = 'game-of-the-year';
  const organizer = (await login(1)).cookie;
  const alice = (await login(2)).cookie;
  const aliceSecondSession = (await login(2)).cookie;
  const bob = (await login(3)).cookie;
  assert.ok(organizer && alice && aliceSecondSession && bob);
  const logo = await fetch(`${base}/zeldone-logo.png`);
  assert.equal(logo.headers.get('content-type'), 'image/png');
  assert.ok((await logo.arrayBuffer()).byteLength > 0);
  assert.equal((await post('/api/proposal', { category, title: 'Alpha' })).status, 401);
  assert.equal((await post('/api/phase', { phase: 'vote' })).status, 401);
  assert.equal((await post('/api/phase', { phase: 'vote' }, alice)).status, 403);
  assert.equal((await post('/api/phase', { phase: 'vote' }, organizer, 'https://attacker.example')).status, 403);
  assert.equal((await post('/api/proposal', { category, title: 'Alpha', member: 'somebody-else' }, alice)).status, 200);
  assert.equal((await post('/api/proposal', { category, title: 'Beta' }, bob)).status, 200);
  assert.equal((await post('/api/proposal', { category: 'narrative', title: 'Story A' }, alice)).status, 200);
  assert.equal((await post('/api/proposal', { category: 'narrative', title: 'Story B' }, bob)).status, 200);
  assert.equal((await post('/api/proposal', { category: 'audio-design', title: 'Organizer pick' }, organizer)).status, 200);
  assert.equal((await get('/api/state?member=somebody-else', alice)).body.categories[0].proposal, 'Alpha');
  assert.equal((await post('/api/phase', { phase: 'vote' }, organizer)).status, 200);
  assert.equal((await post('/api/vote', { category, title: 'not nominated' }, alice)).status, 400);
  assert.equal((await post('/api/vote', { category, title: 'Beta', member: 'forged' }, alice)).status, 200);
  assert.equal((await post('/api/vote', { category, title: 'Alpha', member: 'different-forgery' }, aliceSecondSession)).status, 200);
  assert.equal((await post('/api/vote', { category, title: 'Beta' }, bob)).status, 200);
  assert.equal((await post('/api/vote', { category: 'narrative', title: 'Story A' }, alice)).status, 200);
  assert.equal((await post('/api/vote', { category: 'audio-design', title: 'Organizer pick' }, organizer)).status, 200);
  assert.equal((await get('/api/state', alice)).body.categories[0].vote, 'Alpha');
  assert.equal((await get('/api/state', organizer)).body.categories.find(item => item.id === 'audio-design').vote, 'Organizer pick');
  assert.equal((await post('/api/phase', { phase: 'presentation' }, organizer)).status, 200);
  for (const stage of ['candidates', 'finalists', 'winner']) {
    assert.equal((await post('/api/reveal', { category, stage })).status, 401);
    assert.equal((await post('/api/reveal', { category, stage }, alice)).status, 403);
  }
  assert.deepEqual((await post('/api/reveal', { category: 'narrative', stage: 'finalists' }, organizer)).body, {
    finalists: [...defaultNominees.narrative, 'Story A', 'Story B'].sort((a, b) => a.localeCompare(b))
  });
  assert.deepEqual((await post('/api/reveal', { category, stage: 'finalists' }, organizer)).body, { finalists: ['Alpha', 'Beta'] });
  assert.deepEqual((await post('/api/reveal', { category, stage: 'winner' }, organizer)).body.winners, [
    { title: 'Alpha', votes: 1, percentage: 50, rank: 1 },
    { title: 'Beta', votes: 1, percentage: 50, rank: 1 }
  ]);
  assert.equal((await post('/api/vote', { category, title: 'Beta' }, alice)).status, 400);
  assert.equal((await post('/api/logout', {}, alice)).status, 200);
  assert.equal((await get('/api/state', alice)).body.auth.user, null);
});

test('login rejects invalid state, nonce, audience and expired tokens', async t => {
  const { base, login, get } = await setup(t);
  for (const option of ['badState', 'badNonce', 'badAudience', 'badIssuer', 'badSignature', 'expired']) {
    const result = await login(2, { [option]: true });
    assert.equal(result.location, '/?login=failed', option);
    assert.equal(result.cookie, undefined, option);
  }
  const success = await login(2);
  assert.equal(success.location, '/');
  assert.equal((await get('/api/state', success.cookie)).body.auth.user.id, '2');
  const replay = await fetch(`${base}/auth/telegram/callback?code=${success.code}&state=${success.state}`, {
    redirect: 'manual', headers: { Cookie: success.loginCookie }
  });
  assert.equal(replay.headers.get('location'), '/?login=failed');
  assert.equal((await get('/api/state', `${success.cookie}tampered`)).body.auth.user, null);
  const stringId = await login(2, { stringId: true });
  assert.equal((await get('/api/state', stringId.cookie)).body.auth.user.id, '2');
  const stringOrganizer = await login(1, { stringId: true });
  assert.equal((await get('/api/state', stringOrganizer.cookie)).body.auth.user.organizer, true);
  assert.equal((await login(2, { invalidId: true })).location, '/?login=failed');
});

test('legacy unauthenticated records are not counted as candidates or votes', async t => {
  const { directory, login, post, get } = await setup(t);
  fs.writeFileSync(path.join(directory, 'awards.json'), JSON.stringify({
    phase: 'proposal', proposals: { 'game-of-the-year': { 'member:fake': 'Old game' } },
    votes: { 'game-of-the-year': { 'member:fake': 'Old game' } }
  }));
  const organizer = (await login(1)).cookie;
  await post('/api/proposal', { category: 'game-of-the-year', title: 'New game' }, organizer);
  await post('/api/phase', { phase: 'vote' }, organizer);
  assert.deepEqual((await get('/api/state')).body.categories[0].candidates,
    [...defaultNominees['game-of-the-year'], 'New game'].sort((a, b) => a.localeCompare(b)));
  await post('/api/phase', { phase: 'presentation' }, organizer);
  assert.deepEqual((await post('/api/reveal', { category: 'game-of-the-year', stage: 'winner' }, organizer)).body.winners, []);
});

test('category changes retain old records and allow nominations for Best Retrogame', async t => {
  const { directory, login, post, get } = await setup(t);
  const oldProposals = { 'telegram:account-1': 'Old nomination' };
  const oldVotes = { 'telegram:account-1': 'Old nomination' };
  const dataPath = path.join(directory, 'awards.json');
  fs.writeFileSync(dataPath, JSON.stringify({
    phase: 'proposal',
    proposals: { accessibility: oldProposals, 'games-for-impact': oldProposals, narrative: { 'telegram:account-1': 'Existing story' } },
    votes: { accessibility: oldVotes, 'games-for-impact': oldVotes }
  }));
  const organizer = (await login(1)).cookie;
  const before = (await get('/api/state', organizer)).body;
  const ids = before.categories.map(category => category.id);
  assert.deepEqual(ids, [
    'game-of-the-year', 'ongoing', 'mobile', 'score-music', 'art-direction', 'narrative',
    'audio-design', 'independent', 'community', 'multiplayer', 'debut-indie', 'rpg',
    'action-adventure', 'action', 'fighting', 'family', 'sim-strategy', 'sports-racing',
    'game-direction', 'performance', 'vr-ar', 'roguelike', 'speedrun', 'streamer', 'retrogame'
  ]);
  assert.ok(!ids.includes('accessibility'));
  assert.ok(!ids.includes('games-for-impact'));
  assert.equal(before.categories.find(category => category.id === 'narrative').proposal, 'Existing story');
  assert.equal((await post('/api/proposal', { category: 'accessibility', title: 'Ignored' }, organizer)).status, 400);
  assert.equal((await post('/api/proposal', { category: 'retrogame', title: 'A classic' }, organizer)).status, 200);
  const stored = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  assert.deepEqual(stored.proposals.accessibility, oldProposals);
  assert.deepEqual(stored.proposals['games-for-impact'], oldProposals);
  assert.deepEqual(stored.votes.accessibility, oldVotes);
  assert.deepEqual(stored.votes['games-for-impact'], oldVotes);
  assert.equal(stored.proposals.narrative['telegram:account-1'], 'Existing story');
  assert.equal((await post('/api/phase', { phase: 'vote' }, organizer)).status, 200);
  assert.deepEqual((await get('/api/state')).body.categories.find(category => category.id === 'retrogame').candidates, ['A classic']);
});

test('default nominees merge with existing data without creating proposals or votes', async t => {
  const { directory, login, post, get } = await setup(t);
  const dataPath = path.join(directory, 'awards.json');
  const original = {
    phase: 'vote',
    proposals: {
      'game-of-the-year': { 'telegram:account-2': 'grand theft auto vi', 'telegram:account-3': 'Friends game' },
      retrogame: { 'telegram:account-2': 'A classic' }
    },
    votes: { 'game-of-the-year': { 'telegram:account-3': 'Friends game' } }
  };
  fs.writeFileSync(dataPath, JSON.stringify(original));
  const organizer = (await login(1)).cookie;
  const alice = (await login(2)).cookie;
  const state = (await get('/api/state', alice)).body;
  const goty = state.categories.find(item => item.id === 'game-of-the-year');
  assert.equal(goty.proposal, 'grand theft auto vi');
  assert.equal(goty.vote, '');
  assert.equal(goty.candidates.filter(title => title.toLowerCase() === 'grand theft auto vi').length, 1);
  assert.ok(goty.candidates.includes('Friends game'));
  assert.deepEqual(state.categories.find(item => item.id === 'retrogame').candidates, ['A classic']);
  assert.deepEqual(JSON.parse(fs.readFileSync(dataPath, 'utf8')), original);
  assert.deepEqual((await get('/api/state', alice)).body.categories, state.categories);
  assert.deepEqual(JSON.parse(fs.readFileSync(dataPath, 'utf8')), original);

  assert.equal((await post('/api/vote', { category: 'game-of-the-year', title: 'Grand Theft Auto VI' }, alice)).status, 200);
  assert.equal((await post('/api/vote', { category: 'mobile', title: 'Pokémon Champions' }, alice)).status, 200);
  assert.equal((await post('/api/phase', { phase: 'presentation' }, organizer)).status, 200);
  const winners = (await post('/api/reveal', { category: 'game-of-the-year', stage: 'winner' }, organizer)).body.winners;
  assert.deepEqual(winners, [
    { title: 'Friends game', votes: 1, percentage: 50, rank: 1 },
    { title: 'grand theft auto vi', votes: 1, percentage: 50, rank: 1 }
  ]);
  assert.deepEqual((await post('/api/reveal', { category: 'mobile', stage: 'winner' }, organizer)).body.winners,
    [{ title: 'Pokémon Champions', votes: 1, percentage: 100, rank: 1 }]);
  assert.deepEqual((await post('/api/reveal', { category: 'narrative', stage: 'winner' }, organizer)).body.winners, []);
  const stored = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  assert.deepEqual(stored.proposals, original.proposals);
  assert.equal(stored.votes['game-of-the-year']['telegram:account-3'], 'Friends game');
  assert.equal(stored.votes['game-of-the-year']['telegram:account-2'], 'grand theft auto vi');
  assert.deepEqual(stored.votes.mobile, { 'telegram:account-2': 'Pokémon Champions' });

  const { createServer } = require('../server');
  const restarted = createServer();
  await new Promise(resolve => restarted.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => restarted.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${restarted.address().port}/api/state`);
  const afterRestart = await response.json();
  assert.deepEqual(afterRestart.categories.find(item => item.id === 'game-of-the-year').candidates, goty.candidates);
  assert.deepEqual(JSON.parse(fs.readFileSync(dataPath, 'utf8')), stored);
});

test('2026 defaults cover matching categories only and leave group categories empty', async t => {
  const { get, login, post } = await setup(t);
  const organizer = (await login(1)).cookie;
  await post('/api/phase', { phase: 'vote' }, organizer);
  const state = (await get('/api/state')).body;
  const counts = {
    'game-of-the-year': 6, ongoing: 5, mobile: 5, 'score-music': 5, 'art-direction': 5,
    narrative: 5, 'audio-design': 5, independent: 5, community: 5, multiplayer: 6,
    'debut-indie': 5, rpg: 5, 'action-adventure': 6, action: 5, fighting: 5,
    family: 5, 'sim-strategy': 5, 'sports-racing': 5, 'game-direction': 5,
    performance: 5, 'vr-ar': 5, roguelike: 0, speedrun: 0, streamer: 0, retrogame: 0
  };
  assert.deepEqual(Object.fromEntries(state.categories.map(item => [item.id, item.candidates.length])), counts);
  assert.ok(state.categories.find(item => item.id === 'performance').candidates.includes('Patrick Gibson as James Bond (007 First Light)'));
  assert.ok(state.categories.find(item => item.id === 'mobile').candidates.includes('Pokémon Champions'));
});

test('new categories accept nominations and votes without altering existing data', async t => {
  const { directory, login, post, get } = await setup(t);
  const dataPath = path.join(directory, 'awards.json');
  const original = {
    phase: 'proposal',
    proposals: { narrative: { 'telegram:account-2': 'Existing story' } },
    votes: { narrative: { 'telegram:account-2': 'Existing story' } }
  };
  fs.writeFileSync(dataPath, JSON.stringify(original));
  const organizer = (await login(1)).cookie;
  const member = (await login(2)).cookie;
  const initial = (await get('/api/state', member)).body;
  for (const [id, name, title] of [
    ['roguelike', 'Best Roguelike', 'A roguelike'],
    ['speedrun', 'Best Speedrun', 'A speedrun'],
    ['streamer', 'Best Streamer', 'A streamer']
  ]) {
    assert.equal(initial.categories.find(category => category.id === id).name, name);
    assert.equal((await post('/api/proposal', { category: id, title }, member)).status, 200);
  }
  await post('/api/phase', { phase: 'vote' }, organizer);
  const voting = (await get('/api/state', member)).body;
  for (const [id, title] of [['roguelike', 'A roguelike'], ['speedrun', 'A speedrun'], ['streamer', 'A streamer']]) {
    assert.deepEqual(voting.categories.find(category => category.id === id).candidates, [title]);
    assert.equal((await post('/api/vote', { category: id, title }, member)).status, 200);
  }
  await post('/api/phase', { phase: 'presentation' }, organizer);
  for (const [id, title] of [['roguelike', 'A roguelike'], ['speedrun', 'A speedrun'], ['streamer', 'A streamer']]) {
    assert.deepEqual((await post('/api/reveal', { category: id, stage: 'winner' }, organizer)).body.winners,
      [{ title, votes: 1, percentage: 100, rank: 1 }]);
  }
  const stored = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  assert.deepEqual(stored.proposals.narrative, original.proposals.narrative);
  assert.deepEqual(stored.votes.narrative, original.votes.narrative);
});

test('organizers can add nominees without changing proposals or votes', async t => {
  const { directory, login, post, get } = await setup(t);
  const organizer = (await login(1)).cookie;
  const member = (await login(2)).cookie;
  const add = (title, cookie = organizer, category = 'retrogame') =>
    post('/api/nominee', { category, action: 'add', title }, cookie);
  assert.equal((await add('Game A')).status, 200);
  assert.equal((await post('/api/nominee', { category: 'retrogame', action: 'add', title: 'No session' })).status, 401);
  assert.equal((await add('Unauthorized', member)).status, 403);
  assert.equal((await post('/api/nominee', { category: 'retrogame', action: 'add', title: 'Bad origin' }, organizer, 'https://attacker.example')).status, 403);
  for (const invalid of ['', '  ', '!!!', 'x'.repeat(121)]) assert.equal((await add(invalid)).status, 400);
  assert.equal((await add(' game a ')).status, 400);
  assert.equal((await add('gta 6', organizer, 'game-of-the-year')).status, 400);
  await post('/api/proposal', { category: 'retrogame', title: 'Member game' }, member);
  assert.equal((await add('member game')).status, 400);
  assert.equal((await post('/api/nominee', { category: 'retrogame', title: 'Game A', action: 'rename', newTitle: 'Game B' }, organizer)).status, 200);
  assert.equal((await add('Game A')).status, 400);
  assert.deepEqual((await get('/api/nominees', organizer)).body.categories.find(item => item.id === 'retrogame').candidates,
    ['Game B', 'Member game']);
  const dataPath = path.join(directory, 'awards.json');
  let stored = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  assert.deepEqual(stored.manualNominees.retrogame, ['Game A']);
  assert.deepEqual(stored.proposals.retrogame, { 'telegram:account-2': 'Member game' });
  assert.deepEqual(stored.votes, {});
  assert.equal((await post('/api/nominee', { category: 'retrogame', title: 'Game B', action: 'remove' }, organizer)).status, 200);
  assert.equal((await add('Game A')).status, 400);
  assert.equal((await add('Game B')).status, 400);
  await post('/api/phase', { phase: 'vote' }, organizer);
  assert.equal((await add('New nominee')).status, 200);
  assert.deepEqual((await get('/api/state', member)).body.categories.find(item => item.id === 'retrogame').candidates,
    ['Member game', 'New nominee']);
  assert.equal((await post('/api/vote', { category: 'retrogame', title: 'New nominee' }, member)).status, 200);
  assert.equal((await post('/api/nominee', { category: 'retrogame', title: 'New nominee', action: 'rename', newTitle: 'New name' }, organizer)).status, 200);
  stored = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  assert.deepEqual(stored.proposals.retrogame, { 'telegram:account-2': 'Member game' });
  assert.deepEqual(stored.votes.retrogame, { 'telegram:account-2': 'New name' });
  await post('/api/phase', { phase: 'presentation' }, organizer);
  assert.equal((await add('Too late')).status, 400);
  assert.deepEqual((await post('/api/reveal', { category: 'retrogame', stage: 'winner' }, organizer)).body.winners,
    [{ title: 'New name', votes: 1, percentage: 100, rank: 1 }]);
});

test('organizer merges voting nominees without exposing results or losing votes', async t => {
  const { directory, login, post, get } = await setup(t);
  const organizer = (await login(1)).cookie;
  const alice = (await login(2)).cookie;
  const bob = (await login(3)).cookie;
  const dataPath = path.join(directory, 'awards.json');
  await post('/api/proposal', { category: 'retrogame', title: 'Source original' }, alice);
  await post('/api/proposal', { category: 'retrogame', title: 'Destination' }, bob);
  await post('/api/nominee', { category: 'retrogame', action: 'rename', title: 'Source original', newTitle: 'Source' }, organizer);
  await post('/api/nominee', { category: 'retrogame', action: 'add', title: 'Unvoted' }, organizer);
  const merge = (title, destination, cookie = organizer, category = 'retrogame') =>
    post('/api/nominee', { category, action: 'merge', title, destination }, cookie);
  assert.equal((await merge('Source', 'Destination')).status, 400);
  await post('/api/phase', { phase: 'vote' }, organizer);
  await post('/api/vote', { category: 'retrogame', title: 'Source' }, alice);
  await post('/api/vote', { category: 'retrogame', title: 'Destination' }, bob);
  await post('/api/vote', { category: 'retrogame', title: 'Unvoted' }, organizer);
  await post('/api/vote', { category: 'retrogame', title: 'Destination' }, organizer);
  const before = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  before.votes.retrogame['telegram:account-2'] = 'Source original';
  before.nomineeCovers = { retrogame: { 'source original': 'https://images.example.com/source.png', destination: 'https://images.example.com/destination.png' } };
  fs.writeFileSync(dataPath, JSON.stringify(before));
  const beforeReview = (await get('/api/nominees', organizer)).body;
  assert.equal(beforeReview.categories.find(item => item.id === 'retrogame').totalVotes, 3);
  assert.equal(beforeReview.totalVoters, 3);
  assert.equal((await post('/api/nominee', { category: 'retrogame', action: 'merge', title: 'Source', destination: 'Destination' })).status, 401);
  assert.equal((await merge('Source', 'Destination', alice)).status, 403);
  assert.equal((await post('/api/nominee', { category: 'retrogame', action: 'merge', title: 'Source', destination: 'Destination' }, organizer, 'https://attacker.example')).status, 403);
  for (const [source, target, category] of [
    ['Source', 'Source', 'retrogame'], ['Missing', 'Destination', 'retrogame'],
    ['Source', 'Missing', 'retrogame'], ['Source original', 'Destination', 'retrogame'],
    ['Source', 'Destination', 'speedrun'], ['Source', 'Destination', 'unknown']
  ]) assert.equal((await merge(source, target, organizer, category)).status, 400);
  assert.deepEqual(JSON.parse(fs.readFileSync(dataPath, 'utf8')), before);
  const result = await merge('Source', 'Destination');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { candidates: ['Destination', 'Unvoted'] });
  let stored = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  assert.deepEqual(stored.proposals, before.proposals);
  assert.deepEqual(stored.votes.retrogame, {
    'telegram:account-1': 'Destination', 'telegram:account-2': 'Destination', 'telegram:account-3': 'Destination'
  });
  assert.deepEqual(stored.nomineeCovers.retrogame, { destination: 'https://images.example.com/destination.png' });
  assert.equal((await merge('Source', 'Destination')).status, 400);
  assert.equal((await merge('Unvoted', 'Destination')).status, 200);
  stored = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  assert.equal(Object.keys(stored.votes.retrogame).length, 3);
  assert.equal((await get('/api/state', alice)).body.categories.find(item => item.id === 'retrogame').vote, 'Destination');
  const review = (await get('/api/nominees', organizer)).body;
  assert.deepEqual(review.categories.find(item => item.id === 'retrogame').candidates, ['Destination']);
  assert.equal(review.categories.find(item => item.id === 'retrogame').totalVotes, 3);
  assert.equal(review.totalVoters, 3);
  assert.ok(!JSON.stringify(review).includes('"votes"'));
  assert.equal((await post('/api/vote', { category: 'retrogame', title: 'Source original' }, alice)).status, 200);
  await post('/api/phase', { phase: 'presentation' }, organizer);
  assert.equal((await merge('Destination', 'Unvoted')).status, 400);
  assert.deepEqual((await post('/api/reveal', { category: 'retrogame', stage: 'winner' }, organizer)).body.winners,
    [{ title: 'Destination', votes: 3, percentage: 100, rank: 1 }]);
});

test('nominee review totals only valid votes without exposing individual results', async t => {
  const { directory, login, get, post } = await setup(t);
  const organizer = (await login(1)).cookie;
  const member = (await login(2)).cookie;
  assert.equal((await get('/api/nominees', organizer)).body.totalVoters, 0);
  const data = {
    phase: 'vote',
    proposals: { retrogame: { 'telegram:account-2': 'Original', 'telegram:account-3': 'Other' } },
    manualNominees: { speedrun: ['Run'] },
    nomineeOverrides: { retrogame: { original: 'Merged', removed: null } },
    votes: {
      retrogame: {
        'telegram:account-1': 'Original', 'telegram:account-2': 'Merged',
        'telegram:account-3': 'Other', 'telegram:account-4': 'Missing',
        'telegram:account-5': 'Removed', 'telegram:account-6': null,
        'telegram:account-7': '', 'telegram:': 'Other', 'member:fake': 'Other'
      },
      speedrun: { 'telegram:account-1': 'Run', 'telegram:account-4': 'Run', 'telegram:account-8': 'Missing' },
      accessibility: { 'telegram:account-9': 'Old category' }
    }
  };
  fs.writeFileSync(path.join(directory, 'awards.json'), JSON.stringify(data));
  assert.equal((await get('/api/nominees')).status, 401);
  assert.equal((await get('/api/nominees', member)).status, 403);
  const review = (await get('/api/nominees', organizer)).body;
  const category = review.categories.find(item => item.id === 'retrogame');
  assert.deepEqual(category, {
    id: 'retrogame', name: 'Best Retrogame', candidates: ['Merged', 'Other'], totalVotes: 3, coverOverrides: {}
  });
  assert.equal(review.categories.find(item => item.id === 'roguelike').totalVotes, 0);
  assert.equal(review.categories.find(item => item.id === 'speedrun').totalVotes, 2);
  assert.equal(review.totalVoters, 4);
  const publicState = (await get('/api/state', member)).body;
  assert.ok(!JSON.stringify(publicState).includes('totalVotes'));
  assert.ok(!JSON.stringify(publicState).includes('totalVoters'));
  assert.ok(!JSON.stringify(review).match(/"votes"|"winner"|"results"|"percentage"|telegram:account/));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, 'awards.json'), 'utf8')), data);
  await post('/api/phase', { phase: 'presentation' }, organizer);
  const reveal = (await post('/api/reveal', { category: 'retrogame', stage: 'winner' }, organizer)).body;
  assert.equal(reveal.results.reduce((sum, item) => sum + item.votes, 0), category.totalVotes);
});

test('title variants merge conservatively and resolve votes against nominees', async t => {
  const { directory, login, post, get } = await setup(t);
  const organizer = (await login(1)).cookie;
  const alice = (await login(2)).cookie;
  const bob = (await login(3)).cookie;
  for (const [user, title] of [[alice, 'GTA VI'], [bob, 'grand theft auto: 6']]) {
    assert.equal((await post('/api/proposal', { category: 'game-of-the-year', title }, user)).status, 200);
  }
  await post('/api/proposal', { category: 'retrogame', title: 'Final Fantasy VI' }, alice);
  await post('/api/proposal', { category: 'retrogame', title: 'FF6' }, bob);
  await post('/api/proposal', { category: 'retrogame', title: 'Final Fantasy VII' }, organizer);
  await post('/api/phase', { phase: 'vote' }, organizer);
  const state = (await get('/api/state')).body;
  const goty = state.categories.find(item => item.id === 'game-of-the-year').candidates;
  assert.equal(goty.filter(title => /gta|grand theft auto/i.test(title)).length, 1);
  assert.deepEqual(state.categories.find(item => item.id === 'retrogame').candidates, ['Final Fantasy VI', 'Final Fantasy VII']);
  assert.equal((await post('/api/vote', { category: 'game-of-the-year', title: 'gta 6' }, alice)).status, 200);
  assert.equal((await post('/api/vote', { category: 'game-of-the-year', title: 'Grand Theft Auto VI' }, bob)).status, 200);
  assert.equal((await post('/api/vote', { category: 'retrogame', title: 'ff vi' }, alice)).status, 200);
  assert.equal((await post('/api/vote', { category: 'game-of-the-year', title: 'GTA V' }, organizer)).status, 400);
  const file = path.join(directory, 'awards.json');
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  stored.votes['game-of-the-year']['telegram:account-3'] = 'grand theft auto: 6';
  fs.writeFileSync(file, JSON.stringify(stored));
  await post('/api/phase', { phase: 'presentation' }, organizer);
  assert.equal((await post('/api/reveal', { category: 'game-of-the-year', stage: 'winner' }, organizer)).body.winners[0].votes, 2);
});

test('organizer review and edits preserve records, protect votes, and hide results', async t => {
  const { directory, login, post, get } = await setup(t);
  const organizer = (await login(1)).cookie;
  const alice = (await login(2)).cookie;
  const dataPath = path.join(directory, 'awards.json');
  assert.equal((await get('/api/nominees')).status, 401);
  assert.equal((await get('/api/nominees', alice)).status, 403);
  assert.equal((await post('/api/nominee', { category: 'retrogame', title: 'Example', action: 'remove' }, alice)).status, 403);
  await post('/api/proposal', { category: 'retrogame', title: 'Original game' }, alice);
  const review = (await get('/api/nominees', organizer)).body;
  assert.deepEqual(review.categories.find(item => item.id === 'retrogame').candidates, ['Original game']);
  assert.ok(!JSON.stringify(review).includes('"votes"'));
  assert.equal((await post('/api/nominee', { category: 'retrogame', title: 'Original game', action: 'rename', newTitle: 'Revised game' }, organizer)).status, 200);
  assert.equal(JSON.parse(fs.readFileSync(dataPath, 'utf8')).proposals.retrogame['telegram:account-2'], 'Original game');
  assert.equal((await post('/api/nominee', { category: 'game-of-the-year', title: '007 First Light', action: 'rename', newTitle: 'Control Resonant' }, organizer)).status, 400);
  assert.equal((await post('/api/nominee', { category: 'game-of-the-year', title: '007 First Light', action: 'remove' }, organizer)).status, 200);
  assert.equal((await post('/api/nominee', { category: 'game-of-the-year', title: 'Control Resonant', action: 'rename', newTitle: '007 First Light' }, organizer)).status, 400);
  await post('/api/phase', { phase: 'vote' }, organizer);
  assert.equal((await post('/api/vote', { category: 'retrogame', title: 'Revised game' }, alice)).status, 200);
  assert.equal((await post('/api/nominee', { category: 'retrogame', title: 'Revised game', action: 'remove' }, organizer)).status, 400);
  assert.equal((await post('/api/nominee', { category: 'retrogame', title: 'Revised game', action: 'rename', newTitle: 'Final game' }, organizer)).status, 200);
  assert.equal((await get('/api/state', alice)).body.categories.find(item => item.id === 'retrogame').vote, 'Final game');
  assert.equal((await post('/api/vote', { category: 'retrogame', title: 'Original game' }, organizer)).status, 200);
  assert.equal((await post('/api/vote', { category: 'retrogame', title: 'Revised game' }, organizer)).status, 200);
  assert.equal((await post('/api/nominee', { category: 'game-of-the-year', title: 'Control Resonant', action: 'remove' }, organizer)).status, 400);
  assert.ok(!(await get('/api/state')).body.categories[0].candidates.includes('007 First Light'));
  assert.equal((await post('/api/vote', { category: 'game-of-the-year', title: '007 First Light' }, alice)).status, 400);
  const stored = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  assert.equal(stored.proposals.retrogame['telegram:account-2'], 'Original game');
  assert.equal(stored.votes.retrogame['telegram:account-2'], 'Final game');
  await post('/api/phase', { phase: 'presentation' }, organizer);
  assert.equal((await post('/api/nominee', { category: 'retrogame', title: 'Final game', action: 'rename', newTitle: 'Other' }, organizer)).status, 400);
  assert.deepEqual((await post('/api/reveal', { category: 'retrogame', stage: 'winner' }, organizer)).body.winners,
    [{ title: 'Final game', votes: 2, percentage: 100, rank: 1 }]);
});

test('cover lookup returns only exact Steam matches and caches results', async t => {
  let lookups = 0;
  const { base } = await setup(t, {
    coverFetch: async url => {
      lookups++;
      const title = new URL(url).searchParams.get('term');
      return {
        ok: true,
        json: async () => ({ items: title === 'Cairn'
          ? [{ id: 123, name: 'Cairn' }]
          : [{ id: 456, name: 'Grand Theft Auto: Vice City – The Definitive Edition' }] })
      };
    }
  });
  const getCover = async title => {
    const response = await fetch(`${base}/api/cover?title=${encodeURIComponent(title)}`);
    return { status: response.status, body: await response.json() };
  };
  assert.deepEqual(await getCover('Cairn'), {
    status: 200,
    body: { url: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/123/library_600x900.jpg' }
  });
  assert.deepEqual(await getCover('Cairn'), {
    status: 200,
    body: { url: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/123/library_600x900.jpg' }
  });
  assert.deepEqual(await getCover('Grand Theft Auto VI'), { status: 200, body: { url: null } });
  assert.equal(lookups, 2);
  assert.equal((await getCover(' ')).status, 400);
});

test('organizer can set, retain, and clear a validated nominee cover', async t => {
  const { directory, login, post, get } = await setup(t, {
    coverFetch: async url => {
      const request = new URL(url);
      if (request.pathname.endsWith('/api/appdetails')) {
        const id = request.searchParams.get('appids');
        return {
          ok: true,
          json: async () => ({ [id]: id === '731'
            ? { success: true, data: { name: 'Verified Steam game' } }
            : { success: false } })
        };
      }
      if (request.pathname.endsWith('/api/storesearch/')) {
        const title = request.searchParams.get('term');
        return { ok: true, json: async () => ({ items: [{ id: 987, name: title }] }) };
      }
      assert.fail(`Unexpected Steam endpoint: ${request.pathname}`);
    }
  });
  const organizer = (await login(1)).cookie;
  const member = (await login(2)).cookie;
  const dataPath = path.join(directory, 'awards.json');
  await post('/api/proposal', { category: 'retrogame', title: 'Example game' }, member);

  assert.equal((await post('/api/nominee-cover', {
    category: 'retrogame', title: 'Example game', action: 'set', identifier: '731'
  })).status, 401);
  assert.equal((await post('/api/nominee-cover', {
    category: 'retrogame', title: 'Example game', action: 'set', identifier: '731'
  }, member)).status, 403);
  assert.equal((await post('/api/nominee-cover', {
    category: 'retrogame', title: 'Example game', action: 'set', identifier: '731'
  }, organizer, 'https://attacker.example')).status, 403);
  assert.equal((await post('/api/nominee-cover', {
    category: 'retrogame', title: 'Example game', action: 'set', identifier: 'https://evil.example/app/731'
  }, organizer)).status, 400);
  for (const identifier of [
    'http://images.example/game.jpg',
    'https://user:pass@images.example/game.jpg',
    'https://localhost/game.jpg',
    'https://127.0.0.1/game.jpg',
    'https://[::1]/game.jpg',
    'https://images.example.internal/game.jpg',
    'https://images.example:8443/game.jpg'
  ]) {
    assert.equal((await post('/api/nominee-cover', {
      category: 'retrogame', title: 'Example game', action: 'set', identifier
    }, organizer)).status, 400, identifier);
  }
  assert.equal((await post('/api/nominee-cover', {
    category: 'retrogame', title: 'Example game', action: 'set', identifier: '999'
  }, organizer)).status, 400);

  const set = await post('/api/nominee-cover', {
    category: 'retrogame', title: 'Example game', action: 'set',
    identifier: 'https://store.steampowered.com/app/731/Example_game/?snr=1'
  }, organizer);
  assert.equal(set.status, 200);
  assert.deepEqual(set.body, {
    coverId: 731,
    url: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/731/library_600x900.jpg'
  });
  assert.equal((await post('/api/nominee-cover', {
    category: 'retrogame', title: 'Example game', action: 'set', identifier: '999'
  }, organizer)).status, 400);
  assert.deepEqual((await get('/api/nominees', organizer)).body.categories.find(item => item.id === 'retrogame').coverOverrides,
    { 'Example game': 731 });
  const directUrl = 'https://images.example.com/covers/game%20art.webp?size=large';
  assert.deepEqual(await post('/api/nominee-cover', {
    category: 'retrogame', title: 'Example game', action: 'set', identifier: directUrl
  }, organizer), { status: 200, body: { coverId: null, url: directUrl } });
  assert.deepEqual(JSON.parse(fs.readFileSync(dataPath, 'utf8')).nomineeCovers.retrogame,
    { 'example game': directUrl });
  assert.deepEqual((await get('/api/nominees', organizer)).body.categories.find(item => item.id === 'retrogame').coverOverrides,
    { 'Example game': directUrl });
  const saved = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  assert.deepEqual(saved.proposals.retrogame, { 'telegram:account-2': 'Example game' });
  assert.deepEqual(saved.nomineeCovers.retrogame, { 'example game': directUrl });
  assert.deepEqual((await get('/api/nominees', organizer)).body.categories.find(item => item.id === 'retrogame').coverOverrides,
    { 'Example game': directUrl });

  assert.equal((await post('/api/nominee', {
    category: 'retrogame', title: 'Example game', action: 'rename', newTitle: 'Renamed game'
  }, organizer)).status, 200);
  assert.deepEqual((await get('/api/nominees', organizer)).body.categories.find(item => item.id === 'retrogame').coverOverrides,
    { 'Renamed game': directUrl });
  await post('/api/phase', { phase: 'vote' }, organizer);
  assert.deepEqual((await get('/api/state', member)).body.categories.find(item => item.id === 'retrogame').coverOverrides,
    { 'Renamed game': directUrl });
  assert.equal((await post('/api/vote', { category: 'retrogame', title: 'Renamed game' }, member)).status, 200);
  assert.deepEqual((await post('/api/nominee-cover', {
    category: 'retrogame', title: 'Renamed game', action: 'clear'
  }, organizer)).body, { coverId: null, url: null });
  assert.deepEqual((await get('/api/nominees', organizer)).body.categories.find(item => item.id === 'retrogame').coverOverrides, {});
  assert.equal((await get('/api/cover?title=Renamed%20game')).body.url,
    'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/987/library_600x900.jpg');
  const cleared = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  assert.deepEqual(cleared.votes.retrogame, { 'telegram:account-2': 'Renamed game' });
  assert.deepEqual(cleared.proposals.retrogame, { 'telegram:account-2': 'Example game' });
  assert.deepEqual(cleared.nomineeCovers.retrogame, {});

  await post('/api/phase', { phase: 'presentation' }, organizer);
  assert.equal((await post('/api/nominee-cover', {
    category: 'retrogame', title: 'Renamed game', action: 'set', identifier: '731'
  }, organizer)).status, 400);
});

test('callback failures log useful reasons without logging callback values', async t => {
  const { base, login } = await setup(t);
  const warnings = [];
  const errors = [];
  const originalWarn = console.warn;
  const originalError = console.error;
  console.warn = (...args) => warnings.push(args.join(' '));
  console.error = (...args) => errors.push(args.join(' '));
  t.after(() => { console.warn = originalWarn; console.error = originalError; });
  const badState = await login(2, { badState: true });
  assert.equal(badState.location, '/?login=failed');
  assert.ok(warnings.some(line => line.includes('state did not match')));
  const noCookie = await fetch(`${base}/auth/telegram/callback?code=private-code&state=private-state`, { redirect: 'manual' });
  assert.equal(noCookie.headers.get('location'), '/?login=failed');
  assert.ok(warnings.some(line => line.includes('login cookie is missing')));
  const tokenFailure = await login(2, { tokenFailure: true });
  assert.equal(tokenFailure.location, '/?login=failed');
  assert.ok(errors.some(line => line.includes('Telegram token exchange failed (HTTP 401)')));
  await login(2, { badNonce: true });
  await login(2, { invalidId: true });
  assert.ok(errors.some(line => line.includes('Telegram nonce did not match')));
  assert.ok(errors.some(line => line.includes('Telegram user ID is missing or invalid')));
  assert.ok(!warnings.concat(errors).join(' ').includes('private-code'));
  assert.ok(!warnings.concat(errors).join(' ').includes('private-state'));
  assert.ok(!warnings.concat(errors).join(' ').includes(badState.loginCookie));
});
