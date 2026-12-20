'use strict';
// Checks the server-side totals by running the real aggregation pipeline on sample data.
// Needs the dev package "mingo" (npm i -D mingo); the test is skipped without it.
const test = require('node:test');
const assert = require('node:assert');
let mingo; try { mingo = require('mingo'); } catch (_) { /* skipped below */ }
const { buildSummaryPipeline, formatSummary } = require('../controllers/transactionController');

const U = 'u1', B = 'b1';
const d = s => new Date(s + 'T00:00:00.000Z');
const row = (type, amount, date, paymentMethod = 'cash', category = 'Sales', extra = {}) =>
  ({ userId: U, bookId: B, isDeleted: false, type, amount, date: d(date), paymentMethod, category, ...extra });

const now = d('2026-12-18');
const data = [
  row('income', 1000.1, '2026-12-02'), row('income', 500, '2026-12-10', 'bank'),
  row('expense', 200.05, '2026-12-05', 'cash', 'Rent'), row('expense', 300, '2026-12-06', 'bank', 'Stock'),
  row('expense', 50, '2026-11-20', 'cash', 'Rent'), row('income', 40, '2026-06-30'),
  row('income', 999, '2026-12-03', 'cash', 'Sales', { isDeleted: true }),
  row('income', 777, '2026-12-03', 'cash', 'Sales', { bookId: 'other' }),
  row('income', 888, '2026-12-03', 'cash', 'Sales', { userId: 'u2' }),
  ...Array.from({ length: 5000 }, () => row('income', 1, '2026-12-15')),
];
const run = from => {
  const [facet] = new mingo.Aggregator(buildSummaryPipeline({ userId: U, bookId: B, from: from && d(from), now })).run(data);
  return formatSummary(facet, now);
};

test('totals include every record, ignore deleted and other users/books', { skip: !mingo }, () => {
  const s = run();
  assert.strictEqual(s.totals.incomeCount, 5003);
  assert.strictEqual(s.totals.income, 6540.1);
  assert.strictEqual(s.totals.expense, 550.05);
  assert.strictEqual(s.totals.cash, 6040.1 - 250.05);
  assert.deepStrictEqual(s.byMethod.bank, { income: 500, expense: 300 });
});

test('a period start limits totals and categories, not the 6-month trend', { skip: !mingo }, () => {
  const s = run('2026-12-01');
  assert.strictEqual(s.totals.expense, 500.05);
  assert.deepStrictEqual(s.expenseByCategory, [{ category: 'Stock', total: 300 }, { category: 'Rent', total: 200.05 }]);
  assert.strictEqual(s.monthly.length, 6);
  assert.deepStrictEqual(s.monthly.map(m => m.month), [7, 8, 9, 10, 11, 12]);
  assert.strictEqual(s.monthly[4].expense, 50);   // November
  assert.strictEqual(s.monthly[5].income, 6500.1); // December
  assert.strictEqual(s.monthly[0].income, 0);      // June is outside the window
});

test('an empty book gives zeros, not errors', () => {
  const s = formatSummary({}, now);
  assert.strictEqual(s.totals.income, 0);
  assert.strictEqual(s.monthly.length, 6);
});

// ── Opening balances and money on hand ──
test('cash on hand = opening cash + all cash in - all cash out; POS and mobile count as bank', { skip: !mingo }, () => {
  const rows = [
    row('income', 1000, '2026-12-01', 'cash'),   row('expense', 300, '2026-12-02', 'cash'),
    row('income', 500, '2026-12-03', 'pos'),     row('income', 200, '2026-12-04', 'mobile'),
    row('expense', 100, '2026-12-05', 'bank'),   row('income', 50, '2025-01-01', 'cash'),   // old record still counts
    row('income', 9999, '2026-12-06', 'cash', 'Sales', { isDeleted: true }),                   // deleted: ignored
  ];
  const [facet] = new mingo.Aggregator(buildSummaryPipeline({ userId: U, bookId: B, from: d('2026-12-01'), now })).run(rows);
  const s = formatSummary(facet, now, { cash: 250, bank: 1000 });
  assert.strictEqual(s.balances.cash, 250 + 1000 - 300 + 50);
  assert.strictEqual(s.balances.bank, 1000 + 500 + 200 - 100);
  assert.strictEqual(s.balances.total, s.balances.cash + s.balances.bank);
  assert.deepStrictEqual(s.balances.opening, { cash: 250, bank: 1000 });
  assert.strictEqual(s.totals.income, 1700);     // the period totals still follow the chosen period
});

test('with no opening balance given, balances start from zero', () => {
  const s = formatSummary({ allTime: [{ _id: { type: 'expense', method: 'cash' }, total: 40 }] }, now);
  assert.strictEqual(s.balances.cash, -40);      // negative = an opening balance is probably missing
});

test('category breakdown covers income as well as expenses', { skip: !mingo }, () => {
  const rows = [row('income', 700, '2026-12-02', 'cash', 'Sales'), row('income', 300, '2026-12-03', 'bank', 'Services'),
                row('expense', 120, '2026-12-04', 'cash', 'Transport'), row('income', 50, '2026-12-05', 'cash', 'Sales')];
  const [facet] = new mingo.Aggregator(buildSummaryPipeline({ userId: U, bookId: B, now })).run(rows);
  const s = formatSummary(facet, now);
  assert.deepStrictEqual(s.incomeByCategory, [{ category: 'Sales', total: 750 }, { category: 'Services', total: 300 }]);
  assert.deepStrictEqual(s.expenseByCategory, [{ category: 'Transport', total: 120 }]);
});
