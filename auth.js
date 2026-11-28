const crypto = require('node:crypto');
const { createLocalJWKSet, jwtVerify } = require('jose');

const issuer = 'https://oauth.telegram.org';
const sessionLifetime = 7 * 24 * 60 * 60 * 1000;
const pendingLifetime = 10 * 60 * 1000;
const random = () => crypto.randomBytes(32).toString('base64url');

function createAuth(options = {}) {
  const originValue = options.origin || process.env.APP_ORIGIN || `http://localhost:${process.env.PORT || 3000}`;
  const originUrl = new URL(originValue);
  if (originUrl.origin !== originValue || originUrl.username || originUrl.password ||
      (originUrl.protocol !== 'https:' && !(originUrl.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(originUrl.hostname)))) {
    throw new Error('APP_ORIGIN must be an HTTPS origin (HTTP is allowed only on localhost).');
  }
  const origin = originUrl.origin;
  const clientId = options.clientId ?? process.env.TELEGRAM_CLIENT_ID;
  const clientSecret = options.clientSecret ?? process.env.TELEGRAM_CLIENT_SECRET;
  const organizerIds = new Set((options.organizerIds ?? process.env.TELEGRAM_ORGANIZER_IDS ?? '').split(',').map(id => id.trim()).filter(Boolean));
  if ([...organizerIds].some(id => !/^\d+$/.test(id))) throw new Error('TELEGRAM_ORGANIZER_IDS must contain numeric Telegram IDs.');
  const configured = Boolean(clientId && clientSecret);
  const redirectUri = `${origin}/auth/telegram/callback`;
  const secure = originUrl.protocol === 'https:' ? '; Secure' : '';
  const pending = new Map();
  const sessions = new Map();
  const fetchProvider = options.fetch || fetch;
  function cookie(name, value, maxAge) {
    return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
  }
  function readCookies(req) {
    const result = Object.create(null);
    for (const part of (req.headers.cookie || '').split(';')) {
      const index = part.indexOf('=');
      if (index > 0) result[part.slice(0, index).trim()] = part.slice(index + 1).trim();
    }
    return result;
  }
  function prune(map) {
    const now = Date.now();
    for (const [id, value] of map) if (value.expires <= now) map.delete(id);
  }
  function user(req) {
    const token = readCookies(req).zeldone_session;
    const session = sessions.get(token);
    if (!session) return null;
    if (session.expires <= Date.now()) { sessions.delete(token); return null; }
    return session.user;
  }
  function redirect(res, location, cookies) {
    res.writeHead(303, { Location: location, 'Cache-Control': 'no-store', 'Set-Cookie': cookies });
    res.end();
  }
  function start(res) {
    if (!configured) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end('Telegram sign-in is not configured. Ask the organizer to complete setup.');
    }
    prune(pending);
    if (pending.size >= 10000) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end('Too many sign-in attempts. Please try again later.');
    }
    const handle = random();
    const state = random();
    const verifier = random();
    const nonce = random();
    pending.set(handle, { state, verifier, nonce, expires: Date.now() + pendingLifetime });
    const authorization = new URL(`${issuer}/auth`);
    const params = {
      client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid profile',
      state, nonce, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256'
    };
    for (const [name, value] of Object.entries(params)) authorization.searchParams.set(name, value);
    redirect(res, authorization.toString(), cookie('zeldone_login', handle, 600));
  }
  async function callback(req, res, url) {
    const handle = readCookies(req).zeldone_login;
    const attempt = pending.get(handle);
    pending.delete(handle);
    const clearLogin = cookie('zeldone_login', '', 0);
    let callbackFailure;
    if (!configured) callbackFailure = 'sign-in is not configured';
    else if (!handle) callbackFailure = 'login cookie is missing';
    else if (!attempt) callbackFailure = 'login attempt was not found or was already used';
    else if (attempt.expires <= Date.now()) callbackFailure = 'login attempt expired';
    else if (url.searchParams.get('state') !== attempt.state) callbackFailure = 'state did not match';
    else if (!url.searchParams.get('code')) callbackFailure = 'Telegram did not return an authorization code';
    if (callbackFailure) {
      console.warn(`Telegram sign-in failed: ${callbackFailure}.`);
      return redirect(res, '/?login=failed', clearLogin);
    }
    try {
      const tokenResponse = await fetchProvider(`${issuer}/token`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`
        },
        body: new URLSearchParams({ grant_type: 'authorization_code', code: url.searchParams.get('code'),
          redirect_uri: redirectUri, client_id: clientId, code_verifier: attempt.verifier })
      });
      if (!tokenResponse.ok) throw new Error(`Telegram token exchange failed (HTTP ${tokenResponse.status}).`);
      const tokens = await tokenResponse.json();
      if (typeof tokens.id_token !== 'string' || tokens.id_token.length > 16384) throw new Error('Invalid Telegram ID token.');
      const keysResponse = await fetchProvider(`${issuer}/.well-known/jwks.json`, { redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (!keysResponse.ok) throw new Error(`Telegram signing keys unavailable (HTTP ${keysResponse.status}).`);
      const jwks = await keysResponse.json();
      const { payload } = await jwtVerify(tokens.id_token, createLocalJWKSet(jwks), {
        algorithms: ['RS256'], issuer, audience: clientId, requiredClaims: ['sub', 'iat', 'exp', 'nonce'],
        maxTokenAge: '10m', clockTolerance: 5
      });
      if (payload.nonce !== attempt.nonce) throw new Error('Telegram nonce did not match.');
      if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('Telegram subject is invalid.');
      const id = typeof payload.id === 'number' ? payload.id :
        typeof payload.id === 'string' && /^[1-9]\d{0,15}$/.test(payload.id) ? Number(payload.id) : NaN;
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Telegram user ID is missing or invalid.');
      const account = {
        subject: payload.sub, id: String(id),
        name: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim().slice(0, 80) : 'Telegram user',
        organizer: organizerIds.has(String(payload.id))
      };
      prune(sessions);
      if (sessions.size >= 10000) throw new Error('Too many active sessions.');
      const token = random();
      sessions.delete(readCookies(req).zeldone_session);
      sessions.set(token, { user: account, expires: Date.now() + sessionLifetime });
      redirect(res, '/', [clearLogin, cookie('zeldone_session', token, Math.floor(sessionLifetime / 1000))]);
    } catch (error) {
      console.error('Telegram sign-in failed:', error.message);
      redirect(res, '/?login=failed', clearLogin);
    }
  }
  function logout(req, res) {
    sessions.delete(readCookies(req).zeldone_session);
    res.setHeader('Set-Cookie', cookie('zeldone_session', '', 0));
  }
  return { origin, configured, start, callback, user, logout };
}
module.exports = { createAuth };
