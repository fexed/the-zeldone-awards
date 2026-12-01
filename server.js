const http = require('node:http');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { URL } = require('node:url');
const { createAuth } = require('./auth');
const defaultNominees = require('./nominees-2026');

const categories = [
  ['game-of-the-year', 'Game of the Year', 'The one that had it all.'],
  ['ongoing', 'Best Ongoing Game', 'The game that kept giving.'],
  ['mobile', 'Best Mobile Game', 'Great games, wherever you are.'],
  ['score-music', 'Best Score and Music', 'The soundtrack to your year.'],
  ['art-direction', 'Best Art Direction', 'A world worth looking at.'],
  ['narrative', 'Best Narrative', 'A story that stayed with you.'],
  ['audio-design', 'Best Audio Design', 'Every sound in its right place.'],
  ['independent', 'Best Independent Game', 'Big ideas, independent spirit.'],
  ['community', 'Best Community Support', 'For the players, with the players.'],
  ['multiplayer', 'Best Multiplayer Game', 'Made for playing together.'],
  ['debut-indie', 'Best Debut Indie Game', 'A first impression to remember.'],
  ['rpg', 'Best Role Playing Game', 'Become someone else.'],
  ['action-adventure', 'Best Action / Adventure', 'An adventure worth taking.'],
  ['action', 'Best Action Game', 'For the thrill of the fight.'],
  ['fighting', 'Best Fighting Game', 'One more round.'],
  ['family', 'Best Family Game', 'Better together.'],
  ['sim-strategy', 'Best Sim / Strategy Game', 'One more turn.'],
  ['sports-racing', 'Best Sports / Racing Game', 'The spirit of competition.'],
  ['game-direction', 'Best Game Direction', 'A singular creative vision.'],
  ['performance', 'Best Performance', 'A character brought to life.'],
  ['vr-ar', 'Best VR / AR Game', 'A different kind of immersion.'],
  ['roguelike', 'Best Roguelike', 'One more run.'],
  ['speedrun', 'Best Speedrun', 'Every second counts.'],
  ['streamer', 'Best Streamer', 'The streams worth watching.'],
  ['retrogame', 'Best Retrogame', 'A classic worth revisiting.']
].map(([id, name, description]) => ({ id, name, description }));
const phases = ['proposal', 'vote', 'presentation'];
const dataFile = process.env.AWARDS_DATA_FILE || path.join(__dirname, 'data', 'awards.json');
const publicDir = path.join(__dirname, 'public');

function clean(value, max = 80) {
  if (typeof value !== 'string') throw new Error('Please enter a valid value.');
  const result = value.trim().replace(/\s+/g, ' ');
  if (!result || result.length > max) throw new Error(`Please enter between 1 and ${max} characters.`);
  return result;
}
function key(value) {
  const romans = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10' };
  const normalized = value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^(gta|rdr|ff)(\d+)$/, '$1 $2');
  const words = normalized.split(/\s+/);
  if (words.length > 1 && romans[words[words.length - 1]]) words[words.length - 1] = romans[words[words.length - 1]];
  const abbreviations = { gta: ['grand', 'theft', 'auto'], rdr: ['red', 'dead', 'redemption'], ff: ['final', 'fantasy'] };
  if (words.length === 2 && Object.hasOwn(abbreviations, words[0]) && /^\d+$/.test(words[1])) words.splice(0, 1, ...abbreviations[words[0]]);
  return words.join(' ');
}
function memberKey(user) { return `telegram:${user.subject}`; }
function publicImageUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('Enter a direct HTTPS image URL.');
  let url;
  try { url = new URL(value.trim()); } catch { throw new Error('Enter a direct HTTPS image URL.'); }
  const hostname = url.hostname.toLocaleLowerCase('en-US').replace(/\.$/, '');
  const ipHost = hostname.replace(/^\[|\]$/g, '');
  const reservedSuffixes = ['.localhost', '.local', '.internal', '.test', '.invalid', '.example', '.home', '.lan', '.arpa'];
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
    !hostname.includes('.') || net.isIP(ipHost) ||
    hostname === 'localhost' || reservedSuffixes.some(suffix => hostname.endsWith(suffix))) {
    throw new Error('Use an HTTPS image URL on a public domain, without credentials or a port.');
  }
  url.hash = '';
  return url.href;
}
function parseCoverInput(value) {
  if (typeof value !== 'string') throw new Error('Enter a Steam app ID or Steam store URL.');
  const input = value.trim();
  if (/^\d{1,10}$/.test(input)) return { id: checkedSteamId(input) };
  let url;
  try { url = new URL(input); } catch { throw new Error('Enter a Steam app ID, Steam store link or direct HTTPS image URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw new Error('Use an HTTPS image URL without credentials or a port.');
  }
  const hostname = url.hostname.toLocaleLowerCase('en-US').replace(/\.$/, '');
  if (hostname === 'store.steampowered.com') {
    const match = url.pathname.match(/^\/app\/(\d{1,10})(?:\/.*)?$/);
    if (!match) throw new Error('Enter a valid Steam store app link.');
    return { id: checkedSteamId(match[1]) };
  }
  return { url: publicImageUrl(input) };
}
function checkedSteamId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('Enter a valid Steam app ID.');
  return id;
}
function steamCoverUrl(id) {
  return Number.isSafeInteger(id) && id > 0
    ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${id}/library_600x900.jpg`
    : null;
}
function load() {
  if (!fs.existsSync(dataFile)) return { phase: 'proposal', proposals: {}, votes: {} };
  return JSON.parse(fs.readFileSync(dataFile, 'utf8'));
}
function save(data) {
  fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  const temp = `${dataFile}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(data, null, 2));
  fs.renameSync(temp, dataFile);
}
function rawCandidates(data, category) {
  return Object.entries(data.proposals[category] || {}).filter(([member]) => member.startsWith('telegram:'))
    .map(([, title]) => title).concat(defaultNominees[category] || [], data.manualNominees?.[category] || []);
}
function displayTitle(data, category, title) {
  const overrides = data.nomineeOverrides?.[category] || {};
  const normalized = key(title);
  return Object.hasOwn(overrides, normalized) ? overrides[normalized] : title;
}
function candidates(data, category) {
  const unique = new Map();
  for (const raw of rawCandidates(data, category)) {
    const title = displayTitle(data, category, raw);
    if (title && !unique.has(key(title))) unique.set(key(title), title);
  }
  return [...unique.values()].sort((a, b) => a.localeCompare(b));
}
function findCandidate(data, category, title) {
  const display = displayTitle(data, category, title);
  return display && candidates(data, category).find(candidate => key(candidate) === key(display));
}
function nomineeCoverValue(data, category, title) {
  const covers = data.nomineeCovers?.[category] || {};
  const normalizedTitle = key(title);
  const aliases = rawCandidates(data, category).filter(raw => {
    const display = displayTitle(data, category, raw);
    return display && key(display) === normalizedTitle;
  });
  for (const alias of [...aliases.map(key), normalizedTitle]) {
    const value = covers[alias];
    if (Number.isSafeInteger(value) && value > 0) return value;
    if (typeof value === 'string') {
      try { return publicImageUrl(value); } catch {}
    }
  }
  return null;
}
function nomineeCoverMap(data, category) {
  return Object.fromEntries(candidates(data, category)
    .map(title => [title, nomineeCoverValue(data, category, title)])
    .filter(([, id]) => id !== null));
}
function categoryExists(id) { return categories.some(category => category.id === id); }
function validVotes(data, category) {
  return Object.entries(data.votes[category] || {}).flatMap(([member, vote]) => {
    if (!member.startsWith('telegram:') || member.length === 'telegram:'.length ||
        typeof vote !== 'string' || !key(vote)) return [];
    const candidate = findCandidate(data, category, vote);
    return candidate ? [{ member, candidate }] : [];
  });
}
function results(data, category) {
  const titles = candidates(data, category);
  const counts = new Map(titles.map(title => [key(title), 0]));
  const votes = validVotes(data, category);
  for (const { candidate } of votes) {
    counts.set(key(candidate), counts.get(key(candidate)) + 1);
  }
  const total = votes.length;
  const ranked = titles.map(title => ({ title, votes: counts.get(key(title)) }))
    .filter(item => item.votes > 0)
    .sort((a, b) => b.votes - a.votes || a.title.localeCompare(b.title));
  if (!total) return [];
  return ranked.map((item, index) => ({
    title: item.title,
    votes: item.votes,
    percentage: Math.round(item.votes / total * 100),
    rank: ranked.findIndex(other => other.votes === item.votes) + 1
  }));
}
function send(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
function requestBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 10000) { reject(new Error('Request is too large.')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); } catch { reject(new Error('Invalid request.')); }
    });
    req.on('error', reject);
  });
}
function createServer(options = {}) {
const auth = createAuth(options.auth);
const coverFetch = options.coverFetch || fetch;
const coverCache = new Map();
async function validateSteamCover(id) {
  try {
    const url = new URL('https://store.steampowered.com/api/appdetails');
    url.searchParams.set('appids', String(id));
    url.searchParams.set('l', 'english');
    url.searchParams.set('cc', 'US');
    const response = await coverFetch(url, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error();
    const result = await response.json();
    if (!result[String(id)]?.success || !result[String(id)]?.data?.name) throw new Error();
    return steamCoverUrl(id);
  } catch {
    throw new Error('Steam could not verify that app. Check the ID or store link and try again.');
  }
}
async function coverFor(title) {
  const cacheKey = key(title);
  const cached = coverCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.promise;
  const entry = { expires: 0, promise: null };
  entry.promise = (async () => {
    try {
      const url = new URL('https://store.steampowered.com/api/storesearch/');
      url.searchParams.set('term', title);
      url.searchParams.set('l', 'english');
      url.searchParams.set('cc', 'US');
      const response = await coverFetch(url, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) return null;
      const result = await response.json();
      const match = result.items?.find(item => typeof item.name === 'string' && key(item.name) === cacheKey);
      const appId = Number(match?.id);
      if (!Number.isSafeInteger(appId) || appId <= 0) return null;
      return steamCoverUrl(appId);
    } catch {
      return null;
    }
  })().then(result => {
    entry.expires = Date.now() + (result ? 24 * 60 * 60 * 1000 : 10 * 60 * 1000);
    return result;
  });
  if (coverCache.size >= 500) coverCache.delete(coverCache.keys().next().value);
  coverCache.set(cacheKey, entry);
  return entry.promise;
}
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/auth/telegram') return auth.start(res);
  if (req.method === 'GET' && url.pathname === '/auth/telegram/callback') return auth.callback(req, res, url);
  if (url.pathname.startsWith('/api/')) {
    try {
      if (req.method === 'GET' && url.pathname === '/api/cover') {
        const title = clean(url.searchParams.get('title'), 120);
        return send(res, 200, { url: await coverFor(title) });
      }
      if (req.method === 'GET' && url.pathname === '/api/state') {
        const data = load();
        const user = auth.user(req);
        const member = user ? memberKey(user) : '';
        return send(res, 200, {
          phase: data.phase,
          auth: { configured: auth.configured, user: user ? { id: user.id, name: user.name, organizer: user.organizer } : null },
          categories: categories.map(category => ({
            ...category,
            candidates: data.phase === 'proposal' ? undefined : candidates(data, category.id),
            coverOverrides: nomineeCoverMap(data, category.id),
            proposal: member ? (data.proposals[category.id] || {})[member] || '' : '',
            vote: member ? findCandidate(data, category.id, (data.votes[category.id] || {})[member] || '') || '' : ''
          }))
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/nominees') {
        const user = auth.user(req);
        if (!user) return send(res, 401, { error: 'Sign in with Telegram first.' });
        if (!user.organizer) return send(res, 403, { error: 'Only an organizer can review nominees.' });
        const data = load();
        const voters = new Set();
        const reviewCategories = categories.map(category => {
          const votes = validVotes(data, category.id);
          for (const { member } of votes) voters.add(member);
          return {
            id: category.id, name: category.name, candidates: candidates(data, category.id), totalVotes: votes.length,
            coverOverrides: nomineeCoverMap(data, category.id)
          };
        });
        return send(res, 200, { phase: data.phase, totalVoters: voters.size, categories: reviewCategories });
      }
      if (req.method !== 'POST') return send(res, 404, { error: 'Not found.' });
      if (req.headers.origin !== auth.origin) return send(res, 403, { error: 'Request origin is not allowed.' });
      if (url.pathname === '/api/logout') {
        auth.logout(req, res);
        return send(res, 200, { ok: true });
      }
      const user = auth.user(req);
      if (['/api/proposal', '/api/vote', '/api/phase', '/api/reveal', '/api/nominee', '/api/nominee-cover'].includes(url.pathname) && !user) {
        return send(res, 401, { error: 'Sign in with Telegram first.' });
      }
      if (url.pathname === '/api/phase' && !user.organizer) return send(res, 403, { error: 'Only an organizer can change the phase.' });
      if (url.pathname === '/api/reveal' && !user.organizer) return send(res, 403, { error: 'Only an organizer can run the presentation.' });
      if (url.pathname === '/api/nominee' && !user.organizer) return send(res, 403, { error: 'Only an organizer can manage nominees.' });
      if (url.pathname === '/api/nominee-cover' && !user.organizer) return send(res, 403, { error: 'Only an organizer can manage nominee covers.' });
      const body = await requestBody(req);
      const data = load();
      if (url.pathname === '/api/phase') {
        if (phases.indexOf(body.phase) !== phases.indexOf(data.phase) + 1) throw new Error('Phases can only move forward one step at a time.');
        data.phase = body.phase;
        save(data);
        return send(res, 200, { phase: data.phase });
      }
      if (!categoryExists(body.category)) throw new Error('Unknown category.');
      if (url.pathname === '/api/nominee-cover') {
        if (data.phase === 'presentation') throw new Error('Nominee covers cannot be changed after the presentation starts.');
        if (!['set', 'clear'].includes(body.action)) throw new Error('Unknown cover action.');
        const title = findCandidate(data, body.category, clean(body.title, 120));
        if (!title) throw new Error('That nominee is no longer available. Refresh and try again.');
        const aliases = rawCandidates(data, body.category).filter(raw => {
          const display = displayTitle(data, body.category, raw);
          return display && key(display) === key(title);
        });
        data.nomineeCovers ||= {};
        data.nomineeCovers[body.category] ||= {};
        const overrides = data.nomineeCovers[body.category];
        if (body.action === 'clear') {
          for (const raw of aliases) delete overrides[key(raw)];
          delete overrides[key(title)];
          save(data);
          return send(res, 200, { coverId: null, url: null });
        }
        const cover = parseCoverInput(body.identifier);
        const imageUrl = cover.id ? await validateSteamCover(cover.id) : cover.url;
        const override = cover.id || cover.url;
        overrides[key(title)] = override;
        save(data);
        return send(res, 200, { coverId: cover.id || null, url: imageUrl });
      }
      if (url.pathname === '/api/nominee') {
        if (data.phase === 'presentation') throw new Error('Nominees cannot be changed after the presentation starts.');
        if (!['add', 'rename', 'remove', 'merge'].includes(body.action)) throw new Error('Unknown nominee action.');
        if (body.action === 'add') {
          const title = clean(body.title, 120);
          if (!key(title)) throw new Error('Enter a nominee containing a letter or number.');
          const display = displayTitle(data, body.category, title);
          if (!display) throw new Error('That title was removed from this category.');
          if (findCandidate(data, body.category, title)) throw new Error('A nominee already matches that title.');
          if (key(display) !== key(title)) throw new Error('That title is already reserved by another nominee.');
          data.manualNominees ||= {};
          data.manualNominees[body.category] ||= [];
          data.manualNominees[body.category].push(title);
          save(data);
          return send(res, 200, { candidates: candidates(data, body.category) });
        }
        if (body.action === 'merge') {
          if (data.phase !== 'vote') throw new Error('Nominees can only be merged during voting.');
          const title = clean(body.title, 120);
          const destination = clean(body.destination, 120);
          const current = candidates(data, body.category);
          if (!current.includes(title) || !current.includes(destination)) {
            throw new Error('A nominee is no longer available. Refresh and try again.');
          }
          if (title === destination) throw new Error('Choose a different destination nominee.');
          const votes = data.votes[body.category] || {};
          const matchingVoters = Object.entries(votes).filter(([member, vote]) =>
            member.startsWith('telegram:') && findCandidate(data, body.category, vote) === title);
          const originals = rawCandidates(data, body.category).filter(raw => {
            const display = displayTitle(data, body.category, raw);
            return display && key(display) === key(title);
          });
          data.nomineeOverrides ||= {};
          data.nomineeOverrides[body.category] ||= {};
          const overrides = data.nomineeOverrides[body.category];
          for (const [source, display] of Object.entries(overrides)) {
            if (display && key(display) === key(title)) overrides[source] = destination;
          }
          for (const original of originals) overrides[key(original)] = destination;
          overrides[key(title)] = destination;
          for (const [member] of matchingVoters) votes[member] = destination;
          const covers = data.nomineeCovers?.[body.category];
          if (covers) {
            for (const original of originals) delete covers[key(original)];
            delete covers[key(title)];
          }
          save(data);
          return send(res, 200, { candidates: candidates(data, body.category) });
        }
        const old = findCandidate(data, body.category, clean(body.title, 120));
        if (!old) throw new Error('That nominee is no longer available. Refresh and try again.');
        const votes = data.votes[body.category] || {};
        const matchingVoters = Object.entries(votes).filter(([member, vote]) =>
          member.startsWith('telegram:') && key(findCandidate(data, body.category, vote) || '') === key(old));
        let replacement = null;
        if (body.action === 'remove') {
          if (data.phase !== 'proposal' || matchingVoters.length) throw new Error('Nominees can only be removed before voting begins.');
        } else {
          replacement = clean(body.newTitle, 120);
          const targetDisplay = displayTitle(data, body.category, replacement);
          if (!targetDisplay) throw new Error('That title was removed from this category.');
          const other = findCandidate(data, body.category, replacement);
          if (other && key(other) !== key(old)) throw new Error('Another nominee already matches that title.');
          if (key(targetDisplay) !== key(replacement) && key(targetDisplay) !== key(old)) {
            throw new Error('That title is already reserved by another nominee.');
          }
        }
        data.nomineeOverrides ||= {};
        data.nomineeOverrides[body.category] ||= {};
        const overrides = data.nomineeOverrides[body.category];
        const originals = rawCandidates(data, body.category).filter(title => {
          const display = displayTitle(data, body.category, title);
          return display && key(display) === key(old);
        });
        const cover = nomineeCoverValue(data, body.category, old);
        data.nomineeCovers ||= {};
        data.nomineeCovers[body.category] ||= {};
        const nomineeCovers = data.nomineeCovers[body.category];
        for (const [source, display] of Object.entries(overrides)) {
          if (display && key(display) === key(old)) overrides[source] = replacement;
        }
        for (const title of originals) overrides[key(title)] = replacement;
        overrides[key(old)] = replacement;
        for (const [member] of matchingVoters) votes[member] = replacement;
        if (body.action === 'remove') {
          for (const title of originals) delete nomineeCovers[key(title)];
          delete nomineeCovers[key(old)];
        } else if (cover !== null) {
          for (const title of originals) nomineeCovers[key(title)] = cover;
          nomineeCovers[key(replacement)] = cover;
        }
        save(data);
        return send(res, 200, { candidates: candidates(data, body.category) });
      }
      if (url.pathname === '/api/proposal') {
        if (data.phase !== 'proposal') throw new Error('Proposals are closed.');
        const member = memberKey(user);
        const title = clean(body.title, 120);
        data.proposals[body.category] ||= {};
        data.proposals[body.category][member] = title;
        save(data);
        return send(res, 200, { title });
      }
      if (url.pathname === '/api/vote') {
        if (data.phase !== 'vote') throw new Error('Voting is closed.');
        const member = memberKey(user);
        const title = findCandidate(data, body.category, clean(body.title, 120));
        if (!title) throw new Error('Please choose a nominated game.');
        data.votes[body.category] ||= {};
        data.votes[body.category][member] = title;
        save(data);
        return send(res, 200, { title });
      }
      if (url.pathname === '/api/reveal') {
        if (data.phase !== 'presentation') throw new Error('The presentation is not open yet.');
        if (!['candidates', 'finalists', 'winner'].includes(body.stage)) throw new Error('Unknown reveal stage.');
        if (body.stage === 'candidates') return send(res, 200, { candidates: candidates(data, body.category) });
        const ranked = results(data, body.category);
        if (body.stage === 'finalists') return send(res, 200, {
          finalists: (ranked.length === 1 ? candidates(data, body.category) : ranked.filter(item => item.rank <= 3).map(item => item.title)).sort((a, b) => a.localeCompare(b))
        });
        return send(res, 200, {
          winners: ranked.filter(item => item.rank === 1),
          results: ranked.filter(item => item.rank <= 3)
        });
      }
      return send(res, 404, { error: 'Not found.' });
    } catch (error) {
      console.error(error);
      return send(res, 400, { error: error.message || 'Something went wrong.' });
    }
  }
  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed.' });
  const files = { '/': ['index.html', 'text/html'], '/style.css': ['style.css', 'text/css'], '/app.js': ['app.js', 'text/javascript'], '/zeldone-logo.png': ['zeldone-logo.png', 'image/png'] };
  const file = files[url.pathname];
  if (!file) return send(res, 404, { error: 'Not found.' });
  fs.readFile(path.join(publicDir, file[0]), (error, content) => {
    if (error) return send(res, 500, { error: 'Could not load the app.' });
    res.writeHead(200, { 'Content-Type': file[1].startsWith('text/') ? `${file[1]}; charset=utf-8` : file[1] });
    res.end(content);
  });
}
return http.createServer(handle);
}
const server = createServer();
if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  server.listen(port, host, () => console.log(`The Zeldone Awards is listening on ${host}:${port}`));
}
module.exports = { server, createServer, categories };
