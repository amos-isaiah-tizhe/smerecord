/**
 * routes/books.js
 *
 * PERFORMANCE NOTES:
 * - GET uses .lean() for the RecordBook query
 * - GET uses a single aggregation instead of N per-book queries (N+1 fix)
 * - GET uses a per-user in-memory cache (2-min TTL) — books change rarely
 *   but totals change with every transaction, so TTL is shorter than categories
 * - Cache is invalidated on every write (POST/PUT/DELETE) so changes appear
 *   immediately after the user performs an action
 */

const express     = require('express');
const router      = express.Router();
const RecordBook  = require('../models/RecordBook');
const Transaction = require('../models/Transaction');
const { protect } = require('../middleware/auth');
const { successResponse, errorResponse } = require('../utils/helpers');

router.use(protect);

// Opening balances: zero or more, two decimals
const parseOpening = body => {
  const values = {};
  for (const key of ['openingCash', 'openingBank']) {
    if (body[key] === undefined || body[key] === '') continue;
    const n = Number(body[key]);
    if (!Number.isFinite(n) || n < 0 || n > 1e12) return { error: 'Opening balances must be zero or more' };
    values[key] = Math.round(n * 100) / 100;
  }
  return { values };
};

// ── In-memory per-user cache ──────────────────────────────────────────────────
// Shorter TTL than categories (2 min vs 5 min) because book totals change
// every time the user logs a transaction. We still cache to avoid hammering
// the DB on every page refresh/navigation.
// ─────────────────────────────────────────────────────────────────────────────
const _cache    = new Map();
// The server runs several workers and each has its own cache, so a cached list could
// show old balances for minutes after a change. Caching is off (0) until a shared cache exists.
const CACHE_TTL = 0;

function getCached(userId) {
  const entry = _cache.get(userId);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    _cache.delete(userId);
    return null;
  }
  return entry.data;
}

function setCached(userId, data) {
  _cache.set(userId, { data, expiresAt: Date.now() + CACHE_TTL });
}

function invalidateCache(userId) {
  _cache.delete(String(userId));
}

// Export so transactionController can call it whenever a transaction is
// created/updated/deleted (book totals change when transactions change)

// GET  /api/books — get all books for logged-in user
router.get('/', async (req, res) => {
  try {
    const userId = String(req.user._id);

    const cached = getCached(userId);
    if (cached) return successResponse(res, cached);

    const books = await RecordBook.find({
      userId: req.user._id,
      isArchived: false
    }).lean();

    // Single aggregation across all of the user's books instead of one
    // query per book (avoids N+1 query fan-out as the number of books grows).
    const totals = await Transaction.aggregate([
      { $match: { userId: req.user._id, isDeleted: false } },
      {
        $group: {
          _id: '$bookId',
          totalIncome:  { $sum: { $cond: [{ $eq: ['$type', 'income']  }, '$amount', 0] } },
          totalExpense: { $sum: { $cond: [{ $eq: ['$type', 'expense'] }, '$amount', 0] } }
        }
      }
    ]);

    const totalsMap = {};
    totals.forEach(t => { totalsMap[t._id.toString()] = t; });

    const booksWithTotals = books.map(book => {
      const t = totalsMap[book._id.toString()];
      return {
        ...book,
        totalIncome:  t ? t.totalIncome  : 0,
        totalExpense: t ? t.totalExpense : 0
      };
    });

    const data = { books: booksWithTotals };
    setCached(userId, data);

    return successResponse(res, data);

  } catch (e) {
    return errorResponse(res, e.message, 500);
  }
});

// POST /api/books — create a new book
router.post('/', async (req, res) => {
  try {
    const { name, currency, description } = req.body;
    if (!name) return errorResponse(res, 'Book name is required');
    const opening = parseOpening(req.body);
    if (opening.error) return errorResponse(res, opening.error, 400);

    const book = await RecordBook.create({
      userId: req.user._id,
      name, currency, description,
      ...opening.values
    });

    invalidateCache(String(req.user._id));

    return successResponse(res, { book }, 'Record book created', 201);
  } catch (e) {
    return errorResponse(res, e.message, 500);
  }
});

// PUT /api/books/:id — update a book
router.put('/:id', async (req, res) => {
  try {
    const opening = parseOpening(req.body);
    if (opening.error) return errorResponse(res, opening.error, 400);

    // Only change what was sent, so setting opening balances never wipes the name
    const changes = { ...opening.values };
    ['name', 'currency', 'description'].forEach(k => { if (req.body[k] !== undefined) changes[k] = req.body[k]; });

    const book = await RecordBook.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      changes,
      { new: true, runValidators: true }
    );
    if (!book) return errorResponse(res, 'Book not found', 404);

    invalidateCache(String(req.user._id));

    return successResponse(res, { book }, 'Book updated');
  } catch (e) {
    return errorResponse(res, e.message, 500);
  }
});

// DELETE /api/books/:id — archive a book
router.delete('/:id', async (req, res) => {
  try {
    const book = await RecordBook.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      { isArchived: true },
      { new: true }
    );
    if (!book) return errorResponse(res, 'Book not found', 404);

    invalidateCache(String(req.user._id));

    return successResponse(res, null, 'Record book archived');
  } catch (e) {
    return errorResponse(res, e.message, 500);
  }
});

module.exports = router;
// Must come after the line above, which replaces module.exports
module.exports.invalidateBooksCache = invalidateCache;
