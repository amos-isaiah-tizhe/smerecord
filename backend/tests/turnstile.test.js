'use strict';
// Bot-check rules: genuine token, right website, right form. Cloudflare is faked.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const verifyTurnstile = require('../middleware/verifyTurnstile');
const siteKeyPages = require('../middleware/siteKeyPages');

const FRONTEND = path.join(__dirname, '../../frontend');
const realFetch = global.fetch;
const keep = { ...process.env };
const reset = () => { global.fetch = realFetch; for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); };

const run = async (expectedAction, { cloudflare, body = { turnstileToken: 'tok' }, env = {} } = {}) => {
  Object.assign(process.env, { NODE_ENV: 'production', TURNSTILE_SECRET_KEY: 'secret-123' }, env);
  global.fetch = async () => { if (cloudflare instanceof Error) throw cloudflare; return { ok: true, json: async () => cloudflare }; };
  const out = { next: false };
  const res = { status(c) { out.status = c; return this; }, json(j) { out.json = j; return this; } };
  const req = { body: { ...body }, ip: '1.1.1.1' };
  await verifyTurnstile(expectedAction)(req, res, () => { out.next = true; });
  out.body = req.body; reset(); return out;
};

test('genuine token from our own site and the right form passes', async () => {
  const r = await run('login', { cloudflare: { success: true, hostname: 'Smerecord-AE5L.onrender.com', action: 'login' }, env: { TURNSTILE_HOSTNAMES: 'smerecord-ae5l.onrender.com, smerecord.onexportalhq.com' } });
  assert.strictEqual(r.next, true);
  assert.strictEqual(r.body.turnstileToken, undefined);          // the token never reaches the route
});

test('a token earned on another website is refused', async () => {
  const r = await run('login', { cloudflare: { success: true, hostname: 'evil.example.com', action: 'login' }, env: { TURNSTILE_HOSTNAMES: 'smerecord-ae5l.onrender.com' } });
  assert.strictEqual(r.next, false); assert.strictEqual(r.status, 403);
});

test('a token from the register form cannot be used to log in', async () => {
  const r = await run('login', { cloudflare: { success: true, hostname: 'smerecord-ae5l.onrender.com', action: 'register' }, env: { TURNSTILE_HOSTNAMES: 'smerecord-ae5l.onrender.com' } });
  assert.strictEqual(r.next, false); assert.strictEqual(r.status, 403);
});

test('a page with no action label (an old cached page) is still accepted', async () => {
  const r = await run('login', { cloudflare: { success: true, hostname: 'smerecord-ae5l.onrender.com', action: '' }, env: { TURNSTILE_HOSTNAMES: 'smerecord-ae5l.onrender.com' } });
  assert.strictEqual(r.next, true);
});

test('with TURNSTILE_HOSTNAMES unset nothing is blocked, and the log says what to set', async () => {
  const warns = []; const w = console.warn; console.warn = (...a) => warns.push(a.join(' '));
  const r = await run('login', { cloudflare: { success: true, hostname: 'smerecord-ae5l.onrender.com', action: 'login' } });
  console.warn = w;
  assert.strictEqual(r.next, true);
  assert.ok(warns.some(m => m.includes('TURNSTILE_HOSTNAMES=smerecord-ae5l.onrender.com')));
});

test('failures: no token, no secret, Cloudflare says no, Cloudflare unreachable', async () => {
  assert.strictEqual((await run('login', { body: {}, cloudflare: {} })).status, 400);
  assert.strictEqual((await run('login', { cloudflare: { success: true }, env: { TURNSTILE_SECRET_KEY: '  ' } })).status, 500);
  assert.strictEqual((await run('login', { cloudflare: { success: false, 'error-codes': ['invalid-input-response'] } })).status, 403);
  const down = await run('login', { cloudflare: new Error('network down') });
  assert.strictEqual(down.status, 500); assert.strictEqual(down.next, false);        // fails closed
});

test('development mode skips the check', async () => {
  const out = { next: false };
  process.env.NODE_ENV = 'development';
  await verifyTurnstile('login')({ body: {} }, {}, () => { out.next = true; });
  reset(); assert.strictEqual(out.next, true);
});

// ── site key setting ──
const serve = async (url, env) => {
  Object.assign(process.env, env);
  const out = { next: false };
  const res = { set() { return this; }, type() { return this; }, send(html) { out.html = html; } };
  await new Promise(ok => { siteKeyPages(FRONTEND)({ method: 'GET', path: url }, res, () => { out.next = true; ok(); }); if (!out.next) setTimeout(ok, 100); });
  reset(); return out;
};

test('the site key from the environment is written into all three widgets', async () => {
  const key = '0x4AAAAAAAnewKeyForTests123';
  for (const url of ['/auth.html', '/auth', '/forgot-password.html']) {
    const r = await serve(url, { TURNSTILE_SITE_KEY: key });
    assert.strictEqual(r.next, false);
    assert.ok(!/data-sitekey="(?!0x4AAAAAAAnewKeyForTests123")/.test(r.html), url);
  }
  const auth = await serve('/auth.html', { TURNSTILE_SITE_KEY: key });
  assert.strictEqual((auth.html.match(/data-sitekey="0x4AAAAAAAnewKeyForTests123"/g) || []).length, 2);    // login and register
  assert.ok(auth.html.includes('id="registerBtn"'));                                                            // the rest of the page is untouched
});

test('without a valid TURNSTILE_SITE_KEY the pages are served unchanged', async () => {
  for (const env of [{}, { TURNSTILE_SITE_KEY: '' }, { TURNSTILE_SITE_KEY: '"><script>alert(1)</script>' }]) {
    assert.strictEqual((await serve('/auth.html', env)).next, true);
  }
  assert.strictEqual((await serve('/index.html', { TURNSTILE_SITE_KEY: '0x4AAAAAAAnewKeyForTests123' })).next, true);   // other pages are never touched
});

test('every widget has an action label that matches its route', () => {
  const auth = fs.readFileSync(path.join(FRONTEND, 'auth.html'), 'utf8');
  const forgot = fs.readFileSync(path.join(FRONTEND, 'forgot-password.html'), 'utf8');
  assert.ok(/data-action="login"[^>]*data-callback="onLoginTurnstile"/.test(auth));
  assert.ok(/data-action="register"[^>]*data-callback="onRegisterTurnstile"/.test(auth));
  assert.ok(/data-action="forgot"[^>]*data-callback="onForgotTurnstile"/.test(forgot));
  const routes = fs.readFileSync(path.join(__dirname, '../routes/auth.js'), 'utf8');
  for (const a of ['register', 'login', 'forgot']) assert.ok(routes.includes(`verifyTurnstile('${a}')`), a);
});
