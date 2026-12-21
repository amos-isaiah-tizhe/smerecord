'use strict';
// Admin panel endpoints: everything is paged, searched and totalled on the server.
const test = require('node:test');
const assert = require('node:assert');
process.env.JWT_SECRET = 'test-secret';

const User = require('../models/User');
const Transaction = require('../models/Transaction');
const RecordBook = require('../models/RecordBook');
const Category = require('../models/Category');
const Notification = require('../models/Notification');
const admin = require('../controllers/adminController');

const res = () => ({ status(c) { this.c = c; return this; }, json(j) { this.j = j; return this; } });

test('month helper handles a year boundary and always returns 6 months', () => {
  const m = admin.lastMonths(6, new Date(Date.UTC(2026, 0, 15)));
  assert.deepStrictEqual(m.map(x => `${x.year}-${x.month}`), ['2025-8', '2025-9', '2025-10', '2025-11', '2025-12', '2026-1']);
});

test('users list: page size is capped, filters and search are built on the server', async () => {
  let filter, skip, lim;
  User.find = f => { filter = f; const q = { sort() { return q; }, skip(n) { skip = n; return q; }, limit(n) { lim = n; return q; }, then: (ok) => ok([]) }; return q; };
  User.countDocuments = async () => 0; Transaction.aggregate = async () => [];
  let r = res(); await admin.getAllUsers({ query: { limit: '100000', page: '3', status: 'unverified', search: 'a.b' } }, r);
  assert.strictEqual(lim, 100);                                   // cannot ask for the whole table at once
  assert.strictEqual(skip, 200);
  assert.deepStrictEqual(filter.isVerified, { $ne: true });
  assert.ok(filter.$or[0].fullName.$regex === 'a\\.b');           // search text is escaped
  assert.strictEqual(r.j.data.pagination.page, 3);
});

test('transactions: search also finds the owner, dates are inclusive, paging is on the server', async () => {
  let filter, lim, skip;
  User.find = () => ({ select() { return this; }, limit() { return this; }, lean: async () => [{ _id: 'owner1' }] });
  const rows = [{ _id: 't1', userId: { fullName: 'Isaiah', businessName: 'OneXportal' } }];
  Transaction.find = f => { filter = f; const q = { sort() { return q; }, skip(n) { skip = n; return q; }, limit(n) { lim = n; return q; }, populate() { return q; }, lean: async () => rows }; return q; };
  Transaction.countDocuments = async () => 41;
  let r = res(); await admin.getAllTransactions({ query: { search: 'onex', type: 'income', paymentMethod: 'cash', from: '2026-12-01', to: '2026-12-17', page: '2', limit: '999' } }, r);
  assert.strictEqual(lim, 100); assert.strictEqual(skip, 100);
  assert.strictEqual(filter.isDeleted, false); assert.strictEqual(filter.type, 'income'); assert.strictEqual(filter.paymentMethod, 'cash');
  assert.strictEqual(filter.date.$lte.toISOString(), '2026-12-17T00:00:00.000Z');
  assert.deepStrictEqual(filter.$or[2], { userId: { $in: ['owner1'] } });
  assert.strictEqual(r.j.data.pagination.total, 41); assert.strictEqual(r.j.data.pagination.totalPages, 1);

  r = res(); await admin.getAllTransactions({ query: { from: 'not-a-date' } }, r);
  assert.strictEqual(r.c, 400);
});

test('overview numbers come from counts, not from a short list', async () => {
  const counts = [];
  User.countDocuments = async f => { counts.push(f); return counts.length === 3 ? 7 : 1000; };
  Transaction.countDocuments = async () => 5000;
  Transaction.aggregate = async () => [{ total: 123456.5 }];
  const r = res(); await admin.getOverviewStats({}, r);
  assert.strictEqual(r.j.data.users.total, 1000);
  assert.ok('unverified' in r.j.data.users);
  assert.strictEqual(r.j.data.transactions.total, 5000);
  assert.strictEqual(r.j.data.transactions.totalIncome, 123456.5);
});

test('registration and transaction trends list every month, even empty ones', async () => {
  const now = new Date();
  User.aggregate = async () => [{ _id: { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 }, count: 4 }];
  let r = res(); await admin.getRegistrationTrend({ query: {} }, r);
  assert.strictEqual(r.j.data.registrations.length, 6);
  assert.strictEqual(r.j.data.registrations[5].count, 4);
  assert.strictEqual(r.j.data.registrations[0].count, 0);

  let call = 0;
  Transaction.aggregate = async () => (++call === 1
    ? [{ _id: { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, type: 'income' }, total: 900, count: 3 }]
    : []);
  r = res(); await admin.getTransactionAnalytics({}, r);
  assert.strictEqual(r.j.data.months.length, 6);
  assert.deepStrictEqual([r.j.data.months[5].income, r.j.data.months[5].expense, r.j.data.months[5].count], [900, 0, 3]);
});

test('delete all users removes their data too', async () => {
  const gone = [];
  User.find = () => ({ select: () => ({ lean: async () => [{ _id: 'a' }, { _id: 'b' }] }) });
  for (const [name, M] of Object.entries({ tx: Transaction, book: RecordBook, cat: Category, notif: Notification })) M.deleteMany = async f => { gone.push(name); return {}; };
  User.deleteMany = async () => ({ deletedCount: 2 });
  require('../models/ActivityLog').create = async () => ({});
  const r = res(); await admin.deleteAllUsers({ admin: { name: 'Root', _id: 'x' } }, r);
  assert.strictEqual(r.j.success, true); assert.strictEqual(r.j.data.deleted, 2);
  assert.deepStrictEqual(gone.sort(), ['book', 'cat', 'notif', 'tx']);
});
