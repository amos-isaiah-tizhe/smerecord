'use strict';
// Registration checks, business-name suggestions, cleanup of unverified accounts and the 24-hour edit window.
// The database and DNS are faked, so no MongoDB or internet is needed.
const test = require('node:test');
const assert = require('node:assert');
process.env.JWT_SECRET = 'test-secret';

const dns = require('dns').promises;
const User = require('../models/User');
const RecordBook = require('../models/RecordBook');
const Category = require('../models/Category');
const Notification = require('../models/Notification');
const Transaction = require('../models/Transaction');

const { checkEmail, domainCanReceiveMail } = require('../utils/emailCheck');
const { cleanupUnverified } = require('../utils/cleanup');
const auth = require('../controllers/authController');
const tx = require('../controllers/transactionController');

const res = () => ({ status(c) { this.c = c; return this; }, json(j) { this.j = j; return this; } });
const dnsOk = () => { dns.resolveMx = async () => [{ exchange: 'mx.example.com', priority: 10 }]; dns.resolve4 = async () => ['1.2.3.4']; };

// ── email check ──
test('email check: format, typos, throwaway domains, unknown domains', async () => {
  dnsOk();
  assert.strictEqual((await checkEmail('not-an-email')).ok, false);
  assert.strictEqual((await checkEmail('ada@gmial.com')).suggestion, 'ada@gmail.com');
  assert.match((await checkEmail('x@mailinator.com')).message, /Temporary/);
  assert.strictEqual((await checkEmail('  Ada@Example.COM ')).email, 'ada@example.com');
  assert.strictEqual((await checkEmail('ada@example.com')).ok, true);

  dns.resolveMx = async () => { throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); };
  dns.resolve4 = async () => { throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); };
  assert.match((await checkEmail('a@no-such-domain-zz.com')).message, /mail server/);
});

test('email check: a DNS outage never blocks a real customer', async () => {
  dns.resolveMx = async () => { throw Object.assign(new Error('x'), { code: 'ESERVFAIL' }); };
  assert.strictEqual(await domainCanReceiveMail('gmail.com'), true);
  dns.resolveMx = async () => { throw Object.assign(new Error('x'), { code: 'ENODATA' }); };   // no MX, has an address
  dns.resolve4 = async () => ['1.2.3.4'];
  assert.strictEqual(await domainCanReceiveMail('small-site.com'), true);
});

// ── business name ──
const takenNames = ['chika store', 'chika store ventures'];
const stubUsers = () => {
  User.findOne = q => q.email ? Promise.resolve(null) : ({ select: () => ({ lean: async () => takenNames.some(n => q.businessName?.$regex?.test(n)) ? { _id: 1 } : null }), then: undefined });
  User.find = q => ({ select: () => ({ lean: async () => takenNames.filter(n => q.businessName.$regex.test(n)).map(businessName => ({ businessName })) }) });
};

test('business name check: free names pass, taken names get suggestions that are free', async () => {
  stubUsers();
  let r = res(); await auth.checkBusinessName({ query: { name: 'Brand New Shop' } }, r);
  assert.strictEqual(r.j.data.available, true);

  r = res(); await auth.checkBusinessName({ query: { name: '  CHIKA   Store ' } }, r);   // case and spaces ignored
  assert.strictEqual(r.j.data.available, false);
  assert.ok(r.j.data.suggestions.length > 0);
  assert.ok(!r.j.data.suggestions.map(s => s.toLowerCase()).includes('chika store ventures'));  // already taken, so not offered
});

// ── registration ──
const regReq = (over = {}) => ({ body: { fullName: 'Ada', businessName: 'Brand New Shop', email: 'ada@example.com', password: 'secret1', ...over } });

test('register: duplicate business name returns 409 with suggestions and creates nothing', async () => {
  dnsOk(); stubUsers();
  let created = false; const realCreate = User.create; User.create = async () => { created = true; };
  const r = res(); await auth.register(regReq({ businessName: 'Chika Store' }), r);
  User.create = realCreate;
  assert.strictEqual(r.c, 409);
  assert.strictEqual(r.j.code, 'BUSINESS_NAME_TAKEN');
  assert.ok(r.j.suggestions.length > 0);
  assert.strictEqual(created, false);
});

test('register: a throwaway email is refused before any account exists', async () => {
  dnsOk(); stubUsers();
  let created = false; const realCreate = User.create; User.create = async () => { created = true; };
  const r = res(); await auth.register(regReq({ email: 'x@mailinator.com' }), r);
  User.create = realCreate;
  assert.strictEqual(r.c, 400);
  assert.strictEqual(r.j.code, 'EMAIL_INVALID');
  assert.strictEqual(created, false);
});

test('register in production: no login token, tells the user to check email', async () => {
  dnsOk(); stubUsers();
  const keep = { ...process.env }, realFetch = global.fetch;
  for (const k of ['BREVO_API_KEY', 'SMTP_HOST']) delete process.env[k];
  Object.assign(process.env, { NODE_ENV: 'production', RESEND_API_KEY: 'rk', EMAIL_FROM: 'a@b.com', CLIENT_URL: 'https://x.test' });
  let emailed = 0; global.fetch = async () => { emailed++; return { ok: true }; };
  const realCreate = User.create, realBook = RecordBook.create;
  User.create = async d => ({ ...d, _id: 'u1', email: d.email, save: async () => {}, toPublicJSON: () => ({}) });
  RecordBook.create = async () => ({});
  const r = res(); await auth.register(regReq(), r);
  User.create = realCreate; RecordBook.create = realBook; global.fetch = realFetch;
  for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep);
  assert.strictEqual(r.c, 201);
  assert.strictEqual(r.j.data.token, undefined);
  assert.strictEqual(r.j.data.requiresVerification, true);
  assert.strictEqual(r.j.data.emailSent, true);
  assert.strictEqual(emailed, 1);
});

// ── cleanup ──
test('cleanup removes only old, unverified accounts that had a verification token and no records', async () => {
  const calls = { users: [], books: 0 };
  let query;
  User.find = q => { query = q; return { select: () => ({ lean: async () => [{ _id: 'old1' }, { _id: 'hasData' }] }) }; };
  Transaction.exists = async f => f.userId === 'hasData';
  RecordBook.deleteMany = async () => { calls.books++; }; Category.deleteMany = async () => {}; Notification.deleteMany = async () => {};
  User.deleteOne = async f => { calls.users.push(f._id); };
  const now = Date.parse('2026-12-20T00:00:00Z');
  const n = await cleanupUnverified({ days: 7, now });
  assert.strictEqual(n, 1);
  assert.deepStrictEqual(calls.users, ['old1']);            // the one holding transactions is kept
  assert.strictEqual(query.isVerified, false);
  assert.ok(query.verificationToken.$exists);                // older accounts without a token are never selected
  assert.strictEqual(query.createdAt.$lt.toISOString(), '2026-12-13T00:00:00.000Z');
});

// ── 24-hour edit window ──
const makeTx = (hoursOld, over = {}) => {
  const t = { _id: 't1', userId: 'u1', type: 'income', amount: 10, createdAt: new Date(Date.now() - hoursOld * 3600e3), saved: false,
    set(u) { Object.assign(this, u); }, async save() { this.saved = true; }, toObject() { return { ...this }; }, ...over };
  return t;
};
const edit = async (t, body, user = 'u1') => {
  Transaction.findOne = async f => (f.userId === t.userId && f._id === 't1' ? t : null);
  const r = res(); await tx.updateTransaction({ params: { id: 't1' }, body, user: { _id: user } }, r); return r;
};

test('edit window: allowed inside 24 hours, locked after, owner only, bad input refused', async () => {
  let t = makeTx(23.9); let r = await edit(t, { amount: '25.5', description: 'fixed' });
  assert.strictEqual(r.j.success, true);
  assert.strictEqual(t.amount, 25.5); assert.strictEqual(t.saved, true);

  t = makeTx(24.1); r = await edit(t, { amount: 99 });
  assert.strictEqual(r.c, 403); assert.strictEqual(r.j.code, 'EDIT_WINDOW_CLOSED');
  assert.strictEqual(t.saved, false); assert.strictEqual(t.amount, 10);

  t = makeTx(1); r = await edit(t, { amount: 5 }, 'someone-else'); assert.strictEqual(r.c, 404);
  t = makeTx(1); r = await edit(t, { amount: 0 }); assert.strictEqual(r.c, 400);
  t = makeTx(1); r = await edit(t, { date: 'nonsense' }); assert.strictEqual(r.c, 400);
  t = makeTx(1); r = await edit(t, { bookId: 'other-book', userId: 'hacker' });
  assert.strictEqual(t.bookId, undefined); assert.strictEqual(t.userId, 'u1');   // cannot move or reassign a record
});

// ── 24-hour delete window ──
const del = async (t, user = 'u1') => {
  Transaction.findOne = async f => (f.userId === t.userId && f._id === 't1' && f.isDeleted === false ? t : null);
  const r = res(); await tx.deleteTransaction({ params: { id: 't1' }, user: { _id: user } }, r); return r;
};

test('delete window: allowed inside 24 hours, locked after, owner only', async () => {
  let t = makeTx(2); let r = await del(t);
  assert.strictEqual(r.j.success, true); assert.strictEqual(t.isDeleted, true); assert.strictEqual(t.saved, true);

  t = makeTx(30); r = await del(t);
  assert.strictEqual(r.c, 403); assert.strictEqual(r.j.code, 'EDIT_WINDOW_CLOSED');
  assert.ok(!t.isDeleted && !t.saved);                      // nothing changed

  t = makeTx(2); r = await del(t, 'someone-else'); assert.strictEqual(r.c, 404);
});

test('transaction lists tell the screen which records are still editable', async () => {
  const now = Date.now();
  const rows = [{ createdAt: new Date(now - 3600e3), updatedAt: new Date(now - 3600e3) }, { createdAt: new Date(now - 40 * 3600e3), updatedAt: new Date(now - 3600e3) }];
  Transaction.find = () => ({ sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => rows });
  Transaction.countDocuments = async () => 2;
  const r = res(); await tx.getTransactions({ query: { bookId: 'b' }, user: { _id: 'u1' } }, r);
  const [fresh, old] = r.j.data.transactions;
  assert.deepStrictEqual([fresh.editable, old.editable], [true, false]);
  assert.strictEqual(old.edited, true);                     // updated well after it was created
});
