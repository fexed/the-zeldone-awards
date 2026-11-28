const http = require('node:http');
const fs = require('node:fs');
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
function key(value) { return value.toLocaleLowerCase('en-US'); }
function memberKey(user) { return `telegram:${user.subject}`; }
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
function candidates(data, category) {
  const titles = Object.entries(data.proposals[category] || {}).filter(([member]) => member.startsWith('telegram:')).map(([, title]) => title);
  titles.push(...(defaultNominees[category] || []));
  const unique = new Map();
  for (const title of titles) if (!unique.has(key(title))) unique.set(key(title), title);
  return [...unique.values()].sort((a, b) => a.localeCompare(b));
}
function categoryExists(id) { return categories.some(category => category.id === id); }
function results(data, category) {
  const titles = candidates(data, category);
  const counts = new Map(titles.map(title => [key(title), 0]));
  for (const [member, vote] of Object.entries(data.votes[category] || {})) {
    if (!member.startsWith('telegram:')) continue;
    if (counts.has(key(vote))) counts.set(key(vote), counts.get(key(vote)) + 1);
  }
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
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
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/auth/telegram') return auth.start(res);
  if (req.method === 'GET' && url.pathname === '/auth/telegram/callback') return auth.callback(req, res, url);
  if (url.pathname.startsWith('/api/')) {
    try {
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
            proposal: member ? (data.proposals[category.id] || {})[member] || '' : '',
            vote: member ? (data.votes[category.id] || {})[member] || '' : ''
          }))
        });
      }
      if (req.method !== 'POST') return send(res, 404, { error: 'Not found.' });
      if (req.headers.origin !== auth.origin) return send(res, 403, { error: 'Request origin is not allowed.' });
      if (url.pathname === '/api/logout') {
        auth.logout(req, res);
        return send(res, 200, { ok: true });
      }
      const user = auth.user(req);
      if (['/api/proposal', '/api/vote', '/api/phase', '/api/reveal'].includes(url.pathname) && !user) {
        return send(res, 401, { error: 'Sign in with Telegram first.' });
      }
      if (url.pathname === '/api/phase' && !user.organizer) return send(res, 403, { error: 'Only an organizer can change the phase.' });
      if (url.pathname === '/api/reveal' && !user.organizer) return send(res, 403, { error: 'Only an organizer can run the presentation.' });
      const body = await requestBody(req);
      const data = load();
      if (url.pathname === '/api/phase') {
        if (phases.indexOf(body.phase) !== phases.indexOf(data.phase) + 1) throw new Error('Phases can only move forward one step at a time.');
        data.phase = body.phase;
        save(data);
        return send(res, 200, { phase: data.phase });
      }
      if (!categoryExists(body.category)) throw new Error('Unknown category.');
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
        const title = candidates(data, body.category).find(candidate => key(candidate) === key(clean(body.title, 120)));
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
