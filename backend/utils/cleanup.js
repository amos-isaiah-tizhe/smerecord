'use strict';
const User = require('../models/User');
const Transaction = require('../models/Transaction');
const RecordBook = require('../models/RecordBook');
const Category = require('../models/Category');
const Notification = require('../models/Notification');

const DAY = 24 * 60 * 60 * 1000;

// Removes accounts that were sent a verification email but never verified it,
// which frees their business name. Older accounts that never had a verification
// token, and any account that holds transactions, are never touched.
const cleanupUnverified = async ({ days = Number(process.env.UNVERIFIED_TTL_DAYS) || 7, now = Date.now() } = {}) => {
  const cutoff = new Date(now - days * DAY);
  const stale = await User.find({
    isVerified: false,
    verificationToken: { $exists: true, $ne: null },
    createdAt: { $lt: cutoff },
  }).select('_id').lean();

  let removed = 0;
  for (const { _id } of stale) {
    if (await Transaction.exists({ userId: _id })) continue;
    await Promise.all([
      RecordBook.deleteMany({ userId: _id }),
      Category.deleteMany({ userId: _id }),
      Notification.deleteMany({ targetUserId: _id }),
    ]);
    await User.deleteOne({ _id });
    removed++;
  }
  return removed;
};

// Every worker runs this; deleting twice is harmless, so no coordination is needed.
const startCleanupSchedule = () => {
  const run = async () => {
    try {
      const n = await cleanupUnverified();
      if (n) console.log(`🧹 Removed ${n} unverified account(s) older than ${Number(process.env.UNVERIFIED_TTL_DAYS) || 7} days`);
    } catch (err) {
      console.error('Cleanup failed:', err.message);
    }
  };
  setTimeout(run, 2 * 60 * 1000).unref();
  setInterval(run, DAY).unref();
};

module.exports = { cleanupUnverified, startCleanupSchedule };
