'use strict';
// Launch-blocker checks. The database is faked, so no MongoDB or .env is needed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
process.env.JWT_SECRET = 'test-secret';
process.env.NODE_ENV = 'development';

const express = require('express');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Transaction = require('../models/Transaction');
const Notification = require('../models/Notification');

const me = '64b000000000000000000001';
const other = '64b000000000000000000002';
const lean = value => ({ lean: async () => value, sort() { return this; }, limit() { return this; }, select: async () => value });

const rows = Array.from({ length: 250 }, () => ({ type: 'income', amount: 1 }));
let password = 'old-password';
User.findById = () => ({
  lean: async () => ({ _id: me }),
  select: async () => ({ comparePassword: async p => p === password, set passwordHash(v) { password = v; }, save: async () => {} }),
});
Transaction.create = async d => d;
Transaction.find = () => lean(rows);
Notification.find = () => lean([{ type: 'broadcast', readBy: [me, other], replies: [{ userId: me, message: 'mine' }, { userId: other, message: 'secret' }] }]);

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
require('../middleware/rateLimits')(app);
app.use('/api/auth', require('../routes/auth'));
app.use('/api/transactions', require('../routes/transactions'));
app.use('/api/books', require('../routes/books'));

let base, server;
test.before(() => new Promise(done => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; done(); }); }));
test.after(() => server.close());

const call = async (method, url, body, extra = {}) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + jwt.sign({ id: me }, 'test-secret'), ...extra },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};

test('1: saving a transaction reports success', async () => {
  const r = await call('POST', '/api/transactions', { bookId: me, type: 'income', amount: 5, date: '2026-12-17' });
  assert.strictEqual(r.status, 201);
});

test('2: every record is returned, not just the first page', async () => {
  const r = await call('GET', '/api/transactions/all');
  assert.strictEqual(r.data.transactions.length, 250);
});

test('3: the page named in the verification email exists', () => {
  assert.ok(fs.existsSync(path.join(__dirname, '../../frontend/verify-email.html')));
});

test('4: profile and notification loads are not throttled as login attempts', async () => {
  for (let i = 0; i < 40; i++) assert.strictEqual((await call('GET', '/api/auth/notifications')).status, 200);
});

test('5: other users\u2019 replies are never sent', async () => {
  const r = await call('GET', '/api/auth/notifications');
  assert.deepStrictEqual(r.data.notifications[0].replies.map(x => x.message), ['mine']);
  assert.deepStrictEqual(r.data.notifications[0].readBy, [me]);
});

test('6: change password works', async () => {
  const r = await call('PUT', '/api/auth/me/password', { currentPassword: 'old-password', newPassword: 'new-password' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(password, 'new-password');
});

test('login attempts are still limited', async () => {
  let last;
  for (let i = 0; i < 25; i++) last = await call('POST', '/api/auth/login', {}, { 'X-Forwarded-For': '9.9.9.9' });
  assert.strictEqual(last.status, 429);
});

// ── Password change signs out older logins ──
test('a token issued before a password change is rejected', async () => {
  const stale = jwt.sign({ id: me, iat: Math.floor(Date.now() / 1000) - 60 }, 'test-secret');
  const prev = User.findById;
  User.findById = () => ({ lean: async () => ({ _id: me, passwordChangedAt: new Date() }) });
  const res = await fetch(base + '/api/auth/notifications', { headers: { Authorization: 'Bearer ' + stale } });
  User.findById = prev;
  assert.strictEqual(res.status, 401);
});

// ── Email provider choice ──
test('email provider is chosen from the environment', () => {
  const { getProvider } = require('../utils/mailer');
  const keep = { ...process.env };
  for (const k of ['BREVO_API_KEY', 'RESEND_API_KEY', 'SMTP_HOST']) delete process.env[k];
  assert.strictEqual(getProvider(), 'none');
  process.env.SMTP_HOST = 'smtp.example.com'; assert.strictEqual(getProvider(), 'smtp');
  process.env.RESEND_API_KEY = 'k'; assert.strictEqual(getProvider(), 'resend');
  process.env.BREVO_API_KEY = 'k'; assert.strictEqual(getProvider(), 'brevo');
  Object.assign(process.env, keep);
});

test('with no provider configured, sending fails loudly instead of silently', async () => {
  const { sendEmail } = require('../utils/mailer');
  const keep = { ...process.env };
  for (const k of ['BREVO_API_KEY', 'RESEND_API_KEY', 'SMTP_HOST']) delete process.env[k];
  await assert.rejects(() => sendEmail({ to: 'a@b.c', subject: 's', html: '<p>x</p>' }), /No email provider/);
  Object.assign(process.env, keep);
});

test('Brevo and Resend requests are shaped correctly', async () => {
  const { sendEmail } = require('../utils/mailer');
  const realFetch = global.fetch; const calls = [];
  global.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: true }; };
  const keep = { ...process.env };
  for (const k of ['BREVO_API_KEY', 'RESEND_API_KEY', 'SMTP_HOST']) delete process.env[k];
  process.env.EMAIL_FROM = 'hello@example.com';
  process.env.BREVO_API_KEY = 'bk';
  await sendEmail({ to: 'u@x.com', subject: 'Hi', html: '<p>x</p>' });
  delete process.env.BREVO_API_KEY; process.env.RESEND_API_KEY = 'rk';
  await sendEmail({ to: 'u@x.com', subject: 'Hi', html: '<p>x</p>' });
  global.fetch = realFetch; Object.assign(process.env, keep);
  assert.match(calls[0].url, /api\.brevo\.com/); assert.strictEqual(calls[0].opts.headers['api-key'], 'bk');
  assert.strictEqual(JSON.parse(calls[0].opts.body).to[0].email, 'u@x.com');
  assert.match(calls[1].url, /api\.resend\.com/); assert.strictEqual(calls[1].opts.headers.Authorization, 'Bearer rk');
});

test('EMAIL_FROM works with or without a display name', () => {
  const { parseFrom } = require('../utils/mailer');
  const keep = process.env.EMAIL_FROM;
  process.env.EMAIL_FROM = 'SME Record <hello@example.com>';
  assert.deepStrictEqual(parseFrom(), { name: 'SME Record', email: 'hello@example.com' });
  process.env.EMAIL_FROM = 'hello@example.com';
  assert.strictEqual(parseFrom().email, 'hello@example.com');
  process.env.EMAIL_FROM = '"Acme, Inc" <a@b.com>';
  assert.deepStrictEqual(parseFrom(), { name: 'Acme, Inc', email: 'a@b.com' });
  if (keep === undefined) delete process.env.EMAIL_FROM; else process.env.EMAIL_FROM = keep;
});

// ── Password-changed notice ──
test('changing the password emails the owner (and never breaks the request)', async () => {
  const keep = { ...process.env }, realFetch = global.fetch, sent = [];
  for (const k of ['BREVO_API_KEY', 'SMTP_HOST']) delete process.env[k];
  process.env.NODE_ENV = 'production'; process.env.RESEND_API_KEY = 'rk';
  process.env.EMAIL_FROM = 'SME Record <noreply@example.com>'; process.env.CLIENT_URL = 'https://app.example.com';
  const prevFind = User.findById;
  User.findById = () => ({
    lean: async () => ({ _id: me }),
    select: async () => ({ fullName: 'Ada <b>', email: 'ada@example.com', comparePassword: async () => true, save: async () => {} }),
  });
  global.fetch = async (url, o) => { if (String(url).includes('resend')) sent.push(JSON.parse(o.body)); return realFetch(url, o); };
  // the app's own calls go to localhost; only Resend calls are captured and faked
  const fake = global.fetch; global.fetch = async (u, o) => String(u).includes('resend') ? (sent.push(JSON.parse(o.body)), { ok: false, status: 500, text: async () => 'boom' }) : realFetch(u, o);
  const r = await call('PUT', '/api/auth/me/password', { currentPassword: 'x', newPassword: 'new-password' });
  await new Promise(r => setTimeout(r, 50));
  global.fetch = realFetch; User.findById = prevFind;
  for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k];
  for (const k of Object.keys(keep)) process.env[k] = keep[k];
  assert.strictEqual(r.status, 200);                       // still succeeds although the email failed
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].to[0], 'ada@example.com');
  assert.match(sent[0].subject, /password was changed/);
  assert.ok(!sent[0].html.includes('<b>'));                // name is escaped
  assert.match(sent[0].html, /forgot-password\.html/);
});

// ── Opening balances on record books ──
test('record book: opening balances are saved, validated, and never wipe other fields', async () => {
  const RecordBook = require('../models/RecordBook');
  let created, update;
  RecordBook.create = async d => { created = d; return { _id: 'b1', ...d }; };
  RecordBook.findOneAndUpdate = async (f, u) => { update = u; return { _id: 'b1', ...u }; };

  let r = await call('POST', '/api/books', { name: 'Shop', openingCash: '1500.456', openingBank: 20000 });
  assert.strictEqual(r.status, 201);
  assert.strictEqual(created.openingCash, 1500.46); assert.strictEqual(created.openingBank, 20000);

  r = await call('PUT', '/api/books/b1', { openingCash: 300 });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(update, { openingCash: 300 });        // name and currency untouched

  for (const bad of [{ openingCash: -5 }, { openingBank: 'abc' }, { openingCash: 1e13 }]) {
    r = await call('PUT', '/api/books/b1', bad);
    assert.strictEqual(r.status, 400);
  }
});

// ── Browser caching: scripts must never be served from a stale cache ──
test('pages and scripts are revalidated on every visit, images may be cached', async () => {
  const os = require('os'), fsx = require('fs'), pathx = require('path');
  const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'static-'));
  fsx.writeFileSync(pathx.join(dir, 'api.js'), 'var a=1;'); fsx.writeFileSync(pathx.join(dir, 'page.html'), '<p>x</p>'); fsx.writeFileSync(pathx.join(dir, 'logo.png'), 'png');
  const a2 = express(); a2.use(require('../middleware/staticFiles')(dir, true));
  const srv = a2.listen(0); const b = `http://127.0.0.1:${srv.address().port}`;
  try {
    const js = await fetch(b + '/api.js');
    assert.strictEqual(js.headers.get('cache-control'), 'no-cache');
    assert.ok(js.headers.get('etag'));
    const status = await new Promise(ok => require('http').get(b + '/api.js', { headers: { 'If-None-Match': js.headers.get('etag') } }, r => { r.resume(); ok(r.statusCode); }));
    assert.strictEqual(status, 304);                                         // cheap when unchanged
    assert.strictEqual((await fetch(b + '/page')).headers.get('cache-control'), 'no-cache');
    assert.match((await fetch(b + '/logo.png')).headers.get('cache-control'), /max-age=86400/);
  } finally { srv.close(); }
});

// ── Clear all data needs the password; a wrong current password must not sign the user out ──
test('clear all data: wrong or missing password deletes nothing, right password clears and re-creates a book', async () => {
  const Tx = require('../models/Transaction'), RB = require('../models/RecordBook'), Cat = require('../models/Category');
  const saved = { find: User.findById, t: Tx.deleteMany, b: RB.deleteMany, c: Cat.deleteMany, create: RB.create };
  const deleted = []; let created = null;
  User.findById = () => ({ businessName: 'Shop', lean: async () => ({ _id: me }), select: async () => ({ comparePassword: async p => p === 'right-pass' }) });
  Tx.deleteMany = async () => deleted.push('tx'); RB.deleteMany = async () => deleted.push('books'); Cat.deleteMany = async () => deleted.push('cats');
  RB.create = async d => { created = d; return d; };
  try {
    let r = await call('DELETE', '/api/auth/me/data', { password: 'wrong' });
    assert.strictEqual(r.status, 403); assert.strictEqual(r.code, 'WRONG_PASSWORD');
    r = await call('DELETE', '/api/auth/me/data', {});
    assert.strictEqual(r.status, 403);
    assert.strictEqual(deleted.length, 0);                        // nothing touched

    r = await call('DELETE', '/api/auth/me/data', { password: 'right-pass' });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(deleted.sort(), ['books', 'cats', 'tx']);
    assert.match(created.name, /Main Book/);
  } finally { User.findById = saved.find; Tx.deleteMany = saved.t; RB.deleteMany = saved.b; Cat.deleteMany = saved.c; RB.create = saved.create; }
});

test('a wrong current password when changing it is refused with 403, not 401 (401 signs the user out)', async () => {
  const prev = User.findById;
  User.findById = () => ({ lean: async () => ({ _id: me }), select: async () => ({ comparePassword: async () => false, save: async () => {} }) });
  const r = await call('PUT', '/api/auth/me/password', { currentPassword: 'nope', newPassword: 'new-password-1' });
  User.findById = prev;
  assert.strictEqual(r.status, 403); assert.strictEqual(r.code, 'WRONG_PASSWORD');
});
