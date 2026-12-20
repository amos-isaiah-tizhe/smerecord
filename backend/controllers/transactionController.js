/**
 * controllers/transactionController.js
 *
 * Handles creating, reading, updating, and deleting transactions.
 * This is called CRUD (Create, Read, Update, Delete).
 */

const mongoose = require('mongoose');
const Transaction = require('../models/Transaction');
const RecordBook = require('../models/RecordBook');
const { successResponse, errorResponse, escapeRegex } = require('../utils/helpers');

// Import the books cache invalidator so that when a transaction is created,
// updated, or deleted, the cached book totals are immediately busted.
// Without this, book totals on the dashboard could show stale numbers for
// up to 2 minutes after a transaction is logged.
let invalidateBooksCache;
try {
  invalidateBooksCache = require('../routes/books').invalidateBooksCache;
} catch (_) {
  invalidateBooksCache = () => {}; // no-op fallback
}

// ─────────────────────────────────────────
// CREATE TRANSACTION
// POST /api/transactions
// ─────────────────────────────────────────
const createTransaction = async (req, res) => {
  try {
    const {
      bookId, type, amount, paymentMethod,
      category, subCategory, description,
      date, referenceNumber, tags
    } = req.body;

    const tx = await Transaction.create({
      userId:          req.user._id,  // from JWT middleware
      bookId,
      type,
      amount:          parseFloat(amount),
      paymentMethod:   paymentMethod || 'cash',
      category:        category || 'Uncategorized',
      subCategory:     subCategory || '',
      description:     description || '',
      date:            new Date(date),
      referenceNumber: referenceNumber || '',
      tags:            tags || []
    });

    // Bust the books cache — totals have changed
    invalidateBooksCache(String(req.user._id));

    return successResponse(res, { transaction: tx }, 'Transaction saved', 201);

  } catch (error) {
    return errorResponse(res, error.message || 'Failed to save transaction', 500);
  }
};

// ─────────────────────────────────────────
// GET ALL TRANSACTIONS (with filtering)
// GET /api/transactions?bookId=xxx&type=income&from=2024-01-01&to=2024-12-31
// ─────────────────────────────────────────
const getTransactions = async (req, res) => {
  try {
    const {
      bookId, type, paymentMethod,
      category, from, to,
      search, page = 1, limit = 50,
      sortBy = 'date', sortOrder = 'desc'
    } = req.query;

    // Build a MongoDB filter object
    // We start with the user's ID so they only see their own data
    const filter = {
      userId:    req.user._id,
      isDeleted: false
    };

    if (bookId)        filter.bookId        = bookId;
    if (type)          filter.type          = type;
    if (paymentMethod) filter.paymentMethod = paymentMethod;
    if (category)      filter.category      = category;

    // Date range filter
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = new Date(from);  // $gte = greater than or equal
      if (to)   filter.date.$lte = new Date(to);    // $lte = less than or equal
    }

    // Text search across description and category
    if (search) {
      const safeSearch = escapeRegex(search);
      filter.$or = [
        { description: { $regex: safeSearch, $options: 'i' } }, // case-insensitive
        { category:    { $regex: safeSearch, $options: 'i' } }
      ];
    }

    // Hard-cap limit to 100 — prevents a single request from pulling the
    // entire transaction history (e.g. limit=999999 would hammer MongoDB
    // and potentially exhaust Node's memory serialising the response).
    const safeLimit = Math.min(Math.max(parseInt(limit) || 50, 1), 100);
    const skip      = (parseInt(page) - 1) * safeLimit;
    const sort      = { [sortBy]: sortOrder === 'asc' ? 1 : -1 };

    // Execute the query
    const [transactions, total] = await Promise.all([
      Transaction.find(filter)
        .sort(sort)
        .skip(skip)
        .limit(safeLimit)
        .lean(),
      Transaction.countDocuments(filter)
    ]);

    // The server decides what is still editable, so a wrong phone clock cannot unlock a record
    const now = Date.now();
    const withFlags = transactions.map(t => ({
      ...t,
      editable: isEditable(t, now),
      edited: new Date(t.updatedAt) - new Date(t.createdAt) > 60 * 1000
    }));

    return successResponse(res, {
      transactions: withFlags,
      pagination: {
        total,
        page:       parseInt(page),
        limit:      safeLimit,
        totalPages: Math.ceil(total / safeLimit)
      }
    });

  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// ─────────────────────────────────────────
// GET SINGLE TRANSACTION
// GET /api/transactions/:id
// ─────────────────────────────────────────
const getTransaction = async (req, res) => {
  try {
    const tx = await Transaction.findOne({
      _id:       req.params.id,
      userId:    req.user._id,
      isDeleted: false
    });

    if (!tx) return errorResponse(res, 'Transaction not found', 404);

    return successResponse(res, { transaction: tx });

  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// ─────────────────────────────────────────
// UPDATE TRANSACTION
// PUT /api/transactions/:id
// ─────────────────────────────────────────
// A transaction can be corrected for 24 hours after it was recorded, then it is read-only.
const EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;
const isEditable = (tx, now = Date.now()) => now - new Date(tx.createdAt).getTime() < EDIT_WINDOW_MS;

const updateTransaction = async (req, res) => {
  try {
    const allowedFields = [
      'type', 'amount', 'paymentMethod',
      'category', 'subCategory', 'description',
      'date', 'referenceNumber', 'tags'
    ];

    const updates = {};
    allowedFields.forEach(field => {
      if (req.body[field] !== undefined) updates[field] = req.body[field];
    });

    if (updates.amount !== undefined) {
      updates.amount = parseFloat(updates.amount);
      if (!(updates.amount > 0)) return errorResponse(res, 'Please enter a valid amount', 400);
    }
    if (updates.date !== undefined) {
      updates.date = new Date(updates.date);
      if (isNaN(updates.date.getTime())) return errorResponse(res, 'Please enter a valid date', 400);
    }
    if (updates.type !== undefined && !['income', 'expense'].includes(updates.type)) {
      return errorResponse(res, 'Invalid transaction type', 400);
    }

    const tx = await Transaction.findOne({ _id: req.params.id, userId: req.user._id, isDeleted: false });
    if (!tx) return errorResponse(res, 'Transaction not found', 404);

    if (!isEditable(tx)) {
      return res.status(403).json({
        success: false,
        code: 'EDIT_WINDOW_CLOSED',
        message: 'This transaction can no longer be edited. Records are read-only 24 hours after they are saved.'
      });
    }

    tx.set(updates);
    await tx.save();

    invalidateBooksCache(String(req.user._id));

    return successResponse(res, { transaction: { ...tx.toObject(), editable: true, edited: true } }, 'Transaction updated');

  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// ─────────────────────────────────────────
// DELETE TRANSACTION (soft delete)
// DELETE /api/transactions/:id
// ─────────────────────────────────────────
const deleteTransaction = async (req, res) => {
  try {
    const tx = await Transaction.findOne({ _id: req.params.id, userId: req.user._id, isDeleted: false });
    if (!tx) return errorResponse(res, 'Transaction not found', 404);

    // Same 24-hour rule as editing, otherwise delete-and-re-enter would get around the lock
    if (!isEditable(tx)) {
      return res.status(403).json({
        success: false,
        code: 'EDIT_WINDOW_CLOSED',
        message: 'This transaction can no longer be deleted. Records are read-only 24 hours after they are saved.'
      });
    }

    tx.isDeleted = true;
    await tx.save();

    // Bust the books cache — totals have changed
    invalidateBooksCache(String(req.user._id));

    return successResponse(res, null, 'Transaction deleted');

  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// GET /api/transactions/all?bookId=xxx
// Every record (no paging), so totals, reports and exports are complete
const getAllForUser = async (req, res) => {
  try {
    const filter = { userId: req.user._id, isDeleted: false };
    if (req.query.bookId) filter.bookId = req.query.bookId;
    const transactions = await Transaction.find(filter).sort({ date: -1 }).lean();
    return successResponse(res, { transactions });
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;

// The database does the adding up, so a book with 100,000 records is as fast
// as one with 10. `from` (YYYY-MM-DD) limits the totals and categories to a
// period; the 6-month trend always covers the last 6 calendar months (UTC).
const buildSummaryPipeline = ({ userId, bookId, from, now = new Date() }) => {
  const base = { userId, isDeleted: false };
  if (bookId) base.bookId = bookId;
  const period = from ? { date: { $gte: from } } : {};
  const monthsStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
  return [
    { $match: base },
    { $facet: {
      totals: [
        { $match: period },
        { $group: { _id: { type: '$type', method: '$paymentMethod' }, total: { $sum: '$amount' }, count: { $sum: 1 } } },
      ],
      categories: [
        { $match: period },
        { $group: { _id: { type: '$type', category: '$category' }, total: { $sum: '$amount' } } },
        { $sort: { total: -1 } },
      ],
      allTime: [
        { $group: { _id: { type: '$type', method: '$paymentMethod' }, total: { $sum: '$amount' } } },
      ],
      monthly: [
        { $match: { date: { $gte: monthsStart } } },
        { $group: { _id: { y: { $year: '$date' }, m: { $month: '$date' }, type: '$type' }, total: { $sum: '$amount' } } },
      ],
    } },
  ];
};

// Physical cash vs money held in accounts (bank, POS, mobile money, cheques)
const bucketOf = method => (!method || method === 'cash' || method === 'other') ? 'cash' : 'bank';

const formatSummary = (facet, now = new Date(), opening = { cash: 0, bank: 0 }) => {
  const out = {
    totals: { income: 0, expense: 0, incomeCount: 0, expenseCount: 0, cash: 0 },
    byMethod: { cash: { income: 0, expense: 0 }, bank: { income: 0, expense: 0 } },
    expenseByCategory: [],
    incomeByCategory: [],
    monthly: [],
    balances: {},
  };
  for (const g of facet.totals || []) {
    const { type, method } = g._id;
    out.totals[type] += g.total;
    out.totals[type + 'Count'] += g.count;
    out.byMethod[bucketOf(method)][type] += g.total;
  }
  out.totals.cash = out.byMethod.cash.income - out.byMethod.cash.expense;

  // Money on hand right now: opening balance plus everything ever recorded
  const held = { cash: opening.cash || 0, bank: opening.bank || 0 };
  for (const g of facet.allTime || []) held[bucketOf(g._id.method)] += g._id.type === 'income' ? g.total : -g.total;
  out.balances = {
    cash: round2(held.cash), bank: round2(held.bank), total: round2(held.cash + held.bank),
    opening: { cash: round2(opening.cash || 0), bank: round2(opening.bank || 0) },
  };
  for (const k of ['income', 'expense', 'cash']) out.totals[k] = round2(out.totals[k]);
  for (const m of ['cash', 'bank']) for (const t of ['income', 'expense']) out.byMethod[m][t] = round2(out.byMethod[m][t]);
  for (const c of facet.categories || []) {
    const list = c._id.type === 'income' ? out.incomeByCategory : out.expenseByCategory;
    list.push({ category: c._id.category || 'Other', total: round2(c.total) });
  }
  const found = {};
  for (const g of facet.monthly || []) found[`${g._id.y}-${g._id.m}-${g._id.type}`] = g.total;
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
    out.monthly.push({ year: y, month: m, income: round2(found[`${y}-${m}-income`] || 0), expense: round2(found[`${y}-${m}-expense`] || 0) });
  }
  return out;
};

// GET /api/transactions/summary?bookId=xxx&from=YYYY-MM-DD
const getSummary = async (req, res) => {
  try {
    const { bookId, from } = req.query;
    if (bookId && !mongoose.isValidObjectId(bookId)) return errorResponse(res, 'Invalid book', 400);
    if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) return errorResponse(res, 'Invalid date', 400);
    const pipeline = buildSummaryPipeline({
      userId: req.user._id,
      bookId: bookId ? new mongoose.Types.ObjectId(bookId) : undefined,
      from: from ? new Date(from) : undefined,
    });
    const [facet] = await Transaction.aggregate(pipeline);

    // Opening balances come from the record book(s) being summarised
    const books = await RecordBook.find(
      bookId ? { _id: bookId, userId: req.user._id } : { userId: req.user._id, isArchived: false }
    ).select('openingCash openingBank').lean();
    const opening = books.reduce((a, b) => ({ cash: a.cash + (b.openingCash || 0), bank: a.bank + (b.openingBank || 0) }), { cash: 0, bank: 0 });

    return successResponse(res, formatSummary(facet || {}, new Date(), opening));
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

module.exports = {
  EDIT_WINDOW_MS,
  isEditable,
  buildSummaryPipeline,
  formatSummary,
  getSummary,
  getAllForUser,
  createTransaction,
  getTransactions,
  getTransaction,
  updateTransaction,
  deleteTransaction
};
