/**
 * controllers/adminController.js
 *
 * All admin operations in one file:
 *   - Admin auth (login, get profile)
 *   - User management (list, view, suspend, delete, reset)
 *   - Notifications (send, history)
 *   - Platform analytics
 *   - Activity log
 *   - Platform settings
 *   - Maintenance operations
 */

const Admin = require('../models/Admin');
const User = require('../models/User');
const RecordBook = require('../models/RecordBook');
const Transaction = require('../models/Transaction');
const Category = require('../models/Category');
const Notification = require('../models/Notification');
const ActivityLog = require('../models/ActivityLog');
const PlatformSettings = require('../models/PlatformSettings');
const jwt = require('jsonwebtoken');
const { generateSecureToken, successResponse, errorResponse, escapeRegex } = require('../utils/helpers');

// Admin lists are always paged on the server. These keep page sizes sane.
const pageParams = (q, defLimit = 20) => ({
  page:  Math.max(parseInt(q.page) || 1, 1),
  limit: Math.min(Math.max(parseInt(q.limit) || defLimit, 1), 100),
});

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// The last n calendar months (UTC), oldest first, including the current one
const lastMonths = (n, now = new Date()) => Array.from({ length: n }, (_, i) => {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (n - 1 - i), 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, label: MONTH_NAMES[d.getUTCMonth()] };
});
const mongoose = require('mongoose');

// ──────────────────────────────────────────────────────
// HELPER: generate admin JWT (different claim from user JWT)
// ──────────────────────────────────────────────────────
const generateAdminToken = (adminId) => {
  const secret = process.env.ADMIN_JWT_SECRET || process.env.JWT_SECRET;
  return jwt.sign(
    { id: adminId, role: 'admin' },  // role:'admin' distinguishes from user tokens
    secret,
    { expiresIn: '12h' }             // shorter expiry for admin sessions
  );
};

// ──────────────────────────────────────────────────────
// HELPER: write an activity log entry
// ──────────────────────────────────────────────────────
const writeLog = async (admin, action, category, description, meta = {}) => {
  try {
    await ActivityLog.create({
      adminId: admin._id,
      adminName: admin.name,
      action,
      category,
      description,
      targetUserId: meta.targetUserId || null,
      targetUserName: meta.targetUserName || null,
      metadata: meta,
      ip: meta.ip || null
    });
  } catch (e) {
    // Never let logging failures crash the main operation
    console.warn('⚠️  Activity log write failed:', e.message);
  }
};

// ══════════════════════════════════════════════════════
// ADMIN AUTH
// ══════════════════════════════════════════════════════

/**
 * POST /api/admin/auth/login
 * Admin sign-in. Returns a short-lived JWT.
 */
const adminLogin = async (req, res) => {
  try {
    const { email, username, password } = req.body;
    const identifier = (username || email || '').toLowerCase();

    if (!identifier || !password) {
      return errorResponse(res, 'Username and password are required');
    }

    // Find admin by username OR email
    const admin = await Admin.findOne({
      $or: [
        { username: identifier },
        { email: identifier }
      ]
    }).select('+passwordHash');

    if (!admin || !admin.isActive) {
      return errorResponse(res, 'Invalid credentials', 401);
    }

    const isMatch = await admin.comparePassword(password);
    if (!isMatch) {
      return errorResponse(res, 'Invalid credentials', 401);
    }

    // Update last login timestamp and IP
    admin.lastLogin = new Date();
    admin.lastLoginIP = req.ip || req.headers['x-forwarded-for'];
    await admin.save({ validateBeforeSave: false });

    const token = generateAdminToken(admin._id);

    // Log the login
    await writeLog(admin, 'login', 'auth', `${admin.name} signed in to Admin Panel`, { ip: admin.lastLoginIP });

    return successResponse(res, { token, admin: admin.toPublicJSON() }, 'Admin login successful');

  } catch (error) {
    console.error('Admin login error:', error);
    return errorResponse(res, 'Login failed', 500);
  }
};

/**
 * GET /api/admin/auth/me
 * Returns the currently logged-in admin's profile.
 */
const getAdminProfile = async (req, res) => {
  return successResponse(res, { admin: req.admin.toPublicJSON() });
};

/**
 * PUT /api/admin/auth/me
 * Update admin's own profile / change password.
 */
const updateAdminProfile = async (req, res) => {
  try {
    const { name, currentPassword, newPassword } = req.body;
    const admin = await Admin.findById(req.admin._id).select('+passwordHash');

    if (name) admin.name = name;

    // If changing password, verify the current one first
    if (newPassword) {
      if (!currentPassword) {
        return errorResponse(res, 'Current password is required to set a new one');
      }

      const isMatch = await admin.comparePassword(currentPassword);
      if (!isMatch) {
        return errorResponse(res, 'Current password is incorrect', 401);
      }

      if (newPassword.length < 8) {
        return errorResponse(res, 'New password must be at least 8 characters');
      }

      admin.passwordHash = newPassword; // pre-save hook hashes it
    }

    await admin.save();
    await writeLog(admin, 'update_settings', 'settings', `${admin.name} updated their admin profile`);

    return successResponse(res, { admin: admin.toPublicJSON() }, 'Profile updated');
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// ══════════════════════════════════════════════════════
// USER MANAGEMENT
// ══════════════════════════════════════════════════════

/**
 * GET /api/admin/users
 * List all users with filters, search, and pagination.
 */
const getAllUsers = async (req, res) => {
  try {
    const { status, search, sortBy = 'createdAt', sortOrder = 'desc' } = req.query;
    const { page, limit } = pageParams(req.query);

    const filter = {};
    if (status === 'suspended') filter.isSuspended = true;
    if (status === 'active') filter.isSuspended = { $ne: true };
    if (status === 'unverified') filter.isVerified = { $ne: true };

    if (search) {
      const safeSearch = escapeRegex(String(search).slice(0, 100));
      filter.$or = [
        { fullName: { $regex: safeSearch, $options: 'i' } },
        { email: { $regex: safeSearch, $options: 'i' } },
        { businessName: { $regex: safeSearch, $options: 'i' } }
      ];
    }

    const allowedSort = ['createdAt', 'fullName', 'businessName', 'email'];
    const sort = { [allowedSort.includes(sortBy) ? sortBy : 'createdAt']: sortOrder === 'asc' ? 1 : -1 };

    const [users, total] = await Promise.all([
      User.find(filter).sort(sort).skip((page - 1) * limit).limit(limit),
      User.countDocuments(filter)
    ]);

    // Attach transaction count to each user
    const userIds = users.map(u => u._id);
    const txCounts = await Transaction.aggregate([
      { $match: { userId: { $in: userIds }, isDeleted: false } },
      { $group: { _id: '$userId', count: { $sum: 1 } } }
    ]);
    const txCountMap = {};
    txCounts.forEach(t => { txCountMap[t._id.toString()] = t.count; });

    const enriched = users.map(u => ({
      ...u.toPublicJSON(),
      status: u.isSuspended ? 'suspended' : 'active',
      txCount: txCountMap[u._id.toString()] || 0
    }));

    return successResponse(res, {
      users: enriched,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }
    });
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * GET /api/admin/users/:id
 * Full profile of one user, including stats.
 */
const getUserDetail = async (req, res) => {
  try {
    const user = await User.findById(req.params.id);

    if (!user) {
      return errorResponse(res, 'User not found', 404);
    }

    const userId = user._id;

    const [statsAgg, recentTxs, bookCount, categoryCount] =
      await Promise.all([

        Transaction.aggregate([
          {
            $match: {
              userId,
              isDeleted: false
            }
          },

          {
            $group: {
              _id: null,

              txCount: {
                $sum: 1
              },

              income: {
                $sum: {
                  $cond: [
                    { $eq: ['$type', 'income'] },
                    '$amount',
                    0
                  ]
                }
              },

              expense: {
                $sum: {
                  $cond: [
                    { $eq: ['$type', 'expense'] },
                    '$amount',
                    0
                  ]
                }
              }
            }
          }
        ]),

        Transaction.find({
          userId,
          isDeleted: false
        })
          .select('amount type date category paymentMethod')
          .sort({ date: -1 })
          .limit(10)
          .lean(),

        RecordBook.countDocuments({
          userId,
          isArchived: false
        }),

        Category.countDocuments({
          userId
        })
      ]);

    const stats = statsAgg[0] || {
      txCount: 0,
      income: 0,
      expense: 0
    };

    return successResponse(res, {
      user: {
        ...user.toPublicJSON(),

        status: user.isSuspended
          ? 'suspended'
          : 'active',

        isSuspended: user.isSuspended || false,

        stats: {
          txCount: stats.txCount,
          income: stats.income,
          expense: stats.expense,
          netBalance: stats.income - stats.expense,
          bookCount,
          categoryCount
        }
      },

      recentTransactions: recentTxs
    });

  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * PATCH /api/admin/users/:id/suspend
 * Toggle suspend / reactivate.
 */
const toggleSuspendUser = async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return errorResponse(res, 'User not found', 404);

    const wasSuspended = user.isSuspended;
    user.isSuspended = !wasSuspended;
    user.suspendedAt = wasSuspended ? null : new Date();
    user.suspendedBy = wasSuspended ? null : req.admin._id;
    user.suspendReason = req.body.reason || '';
    await user.save({ validateBeforeSave: false });

    const action = wasSuspended ? 'unsuspend' : 'suspend';
    const verb = wasSuspended ? 'reactivated' : 'suspended';

    await writeLog(req.admin, action, 'user',
      `${req.admin.name} ${verb} user "${user.fullName}"`,
      { targetUserId: user._id, targetUserName: user.fullName, reason: req.body.reason }
    );

    return successResponse(res, {
      userId: user._id, isSuspended: user.isSuspended
    }, `User ${verb} successfully`);
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * DELETE /api/admin/users/:id
 * Permanently delete a user and all their data.
 * Requires superadmin role.
 */
const deleteUser = async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return errorResponse(res, 'User not found', 404);

    const userName = user.fullName;

    // Delete cascade — remove all user's data
    await Promise.all([
      User.findByIdAndDelete(user._id),
      Transaction.deleteMany({ userId: user._id }),
      RecordBook.deleteMany({ userId: user._id }),
      Category.deleteMany({ userId: user._id }),
      Notification.deleteMany({ targetUserId: user._id })
    ]);

    await writeLog(req.admin, 'delete', 'user',
      `${req.admin.name} permanently deleted user "${userName}"`,
      { targetUserName: userName }
    );

    return successResponse(res, null, 'User and all associated data deleted');
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * DELETE /api/admin/users/:id/data
 * Reset a user's data (transactions, books, categories)
 * but keep their account.
 */
const resetUserData = async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return errorResponse(res, 'User not found', 404);

    await Promise.all([
      Transaction.deleteMany({ userId: user._id }),
      RecordBook.deleteMany({ userId: user._id }),
      Category.deleteMany({ userId: user._id })
    ]);

    // Re-create their default book
    await RecordBook.create({
      userId: user._id,
      name: user.businessName + ' — Main Book',
      currency: user.currency || 'NGN'
    });

    await writeLog(req.admin, 'reset', 'user',
      `${req.admin.name} reset all data for user "${user.fullName}"`,
      { targetUserId: user._id, targetUserName: user.fullName }
    );

    return successResponse(res, null, "User's data has been reset");
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// ══════════════════════════════════════════════════════
// NOTIFICATIONS
// ══════════════════════════════════════════════════════

/**
 * POST /api/admin/notifications
 * Send a notification (broadcast or targeted).
 */
const sendNotification = async (req, res) => {
  try {
    const { type, targetUserId, title, message, priority } = req.body;

    if (!title || !message) {
      return errorResponse(res, 'Title and message are required');
    }

    let recipients = [];

    if (type === 'targeted') {
      if (!targetUserId) return errorResponse(res, 'Target user ID required for targeted notifications');
      const user = await User.findById(targetUserId);
      if (!user) return errorResponse(res, 'Target user not found', 404);
      recipients = [user];
    } else {
      // broadcast or system — send to all active users
      recipients = await User.find({ isSuspended: { $ne: true } });
    }

    const notif = await Notification.create({
      sentBy: req.admin._id,
      type: type || 'broadcast',
      targetUserId: type === 'targeted' ? targetUserId : null,
      title,
      message,
      priority: priority || 'normal',
      status: 'sent',
      recipientCount: recipients.length
    });

    await writeLog(req.admin, 'send_notif', 'notif',
      `${req.admin.name} sent ${type} notification: "${title}" to ${recipients.length} user(s)`,
      { notificationId: notif._id, recipientCount: recipients.length }
    );

    return successResponse(res, {
      notification: notif,
      recipientCount: recipients.length
    }, `Notification sent to ${recipients.length} user(s)`, 201);

  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * GET /api/admin/notifications
 * List all sent notifications with pagination.
 */
const getNotifications = async (req, res) => {
  try {
    const { page = 1, limit = 20, type } = req.query;
    const filter = {};
    if (type) filter.type = type;

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [notifs, total] = await Promise.all([
      Notification.find(filter)
        .populate('sentBy', 'name email')
        .populate('targetUserId', 'fullName businessName')
        .populate('replies.userId', 'fullName businessName email')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      Notification.countDocuments(filter)
    ]);

    return successResponse(res, {
      notifications: notifs,
      pagination: { total, page: parseInt(page), limit: parseInt(limit), totalPages: Math.ceil(total / parseInt(limit)) }
    });
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * GET /api/admin/notifications/user/:userId
 * Get notifications for a specific user (their inbox).
 */
const getUserNotifications = async (req, res) => {
  try {
    const { userId } = req.params;
    const notifs = await Notification.find({
      $or: [
        { type: 'broadcast' },
        { type: 'system' },
        { type: 'targeted', targetUserId: userId }
      ]
    })
      .populate('replies.userId', 'fullName businessName email')
      .sort({ createdAt: -1 })
      .limit(50);

    return successResponse(res, { notifications: notifs });
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * DELETE /api/admin/notifications
 * Delete ALL notifications (admin history + every user's inbox, since
 * they're the same collection).
 */
const clearNotifications = async (req, res) => {
  try {
    const result = await Notification.deleteMany({});

    await writeLog(req.admin, 'data', 'system',
      `${req.admin.name} cleared ${result.deletedCount} notifications`
    );

    return successResponse(res, { deleted: result.deletedCount }, 'All notifications cleared');
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * DELETE /api/admin/notifications/:id
 * Delete a single notification.
 */
const deleteNotificationItem = async (req, res) => {
  try {
    const { id } = req.params;
    const deleted = await Notification.findByIdAndDelete(id);

    if (!deleted) {
      return errorResponse(res, 'Notification not found', 404);
    }

    return successResponse(res, { deletedId: id }, 'Notification deleted');
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// ══════════════════════════════════════════════════════
// ANALYTICS
// ══════════════════════════════════════════════════════

/**
 * GET /api/admin/analytics/overview
 * Platform-wide stats for the overview cards.
 */
const getOverviewStats = async (req, res) => {
  try {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const [
      totalUsers, activeUsers, suspendedUsers,
      newThisMonth, unverifiedUsers,
      totalTxs, totalIncome, totalExpense
    ] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ isSuspended: { $ne: true } }),
      User.countDocuments({ isSuspended: true }),
      User.countDocuments({ createdAt: { $gte: monthStart } }),
      User.countDocuments({ isVerified: { $ne: true } }),
      Transaction.countDocuments({ isDeleted: false }),
      Transaction.aggregate([{ $match: { type: 'income', isDeleted: false } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
      Transaction.aggregate([{ $match: { type: 'expense', isDeleted: false } }, { $group: { _id: null, total: { $sum: '$amount' } } }])
    ]);

    return successResponse(res, {
      users: { total: totalUsers, active: activeUsers, suspended: suspendedUsers, newThisMonth, unverified: unverifiedUsers },
      transactions: {
        total: totalTxs,
        totalIncome: totalIncome[0]?.total || 0,
        totalExpense: totalExpense[0]?.total || 0
      }
    });
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * GET /api/admin/analytics/registrations
 * Monthly user registrations for the chart.
 */
const getRegistrationTrend = async (req, res) => {
  try {
    const n = Math.min(Math.max(parseInt(req.query.months) || 6, 1), 12);
    const months = lastMonths(n);
    const since = new Date(Date.UTC(months[0].year, months[0].month - 1, 1));

    const result = await User.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { year: { $year: '$createdAt' }, month: { $month: '$createdAt' } }, count: { $sum: 1 } } }
    ]);
    const found = {};
    result.forEach(r => { found[`${r._id.year}-${r._id.month}`] = r.count; });

    // Every month is listed, even months with no sign-ups, so the chart has no gaps
    return successResponse(res, {
      registrations: months.map(m => ({ year: m.year, month: m.month, label: `${m.label} ${m.year}`, short: m.label, count: found[`${m.year}-${m.month}`] || 0 }))
    });
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * GET /api/admin/analytics/transactions
 * Monthly income vs expense across the whole platform.
 */
const getTransactionAnalytics = async (req, res) => {
  try {
    const months = lastMonths(6);
    const since = new Date(Date.UTC(months[0].year, months[0].month - 1, 1));

    const result = await Transaction.aggregate([
      { $match: { isDeleted: false, date: { $gte: since } } },
      {
        $group: {
          _id: { year: { $year: '$date' }, month: { $month: '$date' }, type: '$type' },
          total: { $sum: '$amount' },
          count: { $sum: 1 }
        }
      }
    ]);

    const byKey = {};
    result.forEach(r => { byKey[`${r._id.year}-${r._id.month}-${r._id.type}`] = r; });
    const monthsOut = months.map(m => {
      const inc = byKey[`${m.year}-${m.month}-income`], exp = byKey[`${m.year}-${m.month}-expense`];
      return {
        year: m.year, month: m.month, label: m.label,
        income: inc ? inc.total : 0, expense: exp ? exp.total : 0,
        count: (inc ? inc.count : 0) + (exp ? exp.count : 0)
      };
    });

    // Payment method breakdown
    const methodBreakdown = await Transaction.aggregate([
      { $match: { isDeleted: false } },
      { $group: { _id: '$paymentMethod', count: { $sum: 1 }, total: { $sum: '$amount' } } },
      { $sort: { total: -1 } }
    ]);

    // Top categories by spending
    const topCategories = await Transaction.aggregate([
      { $match: { type: 'expense', isDeleted: false } },
      { $group: { _id: '$category', total: { $sum: '$amount' }, count: { $sum: 1 } } },
      { $sort: { total: -1 } },
      { $limit: 8 }
    ]);

    return successResponse(res, { months: monthsOut, monthly: result, methodBreakdown, topCategories });
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// ══════════════════════════════════════════════════════
// ACTIVITY LOG
// ══════════════════════════════════════════════════════

/**
 * GET /api/admin/activity
 * Paginated activity log with filters.
 */
const getActivityLog = async (req, res) => {
  try {
    const { page = 1, limit = 30, category, action, from, to } = req.query;
    const filter = {};
    if (category) filter.category = category;
    if (action) filter.action = action;
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      if (to) filter.createdAt.$lte = new Date(to);
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [logs, total] = await Promise.all([
      ActivityLog.find(filter)
        .populate('adminId', 'name email role')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      ActivityLog.countDocuments(filter)
    ]);

    return successResponse(res, {
      logs,
      pagination: { total, page: parseInt(page), limit: parseInt(limit), totalPages: Math.ceil(total / parseInt(limit)) }
    });
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * DELETE /api/admin/activity
 * Clear the activity log (superadmin only).
 */
const clearActivityLog = async (req, res) => {
  try {
    const { before } = req.query; // optional: only delete logs before a date
    const filter = before ? { createdAt: { $lte: new Date(before) } } : {};

    const result = await ActivityLog.deleteMany(filter);

    await writeLog(req.admin, 'data', 'system',
      `${req.admin.name} cleared ${result.deletedCount} activity log entries`
    );

    return successResponse(res, { deleted: result.deletedCount }, 'Activity log cleared');
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * DELETE /api/admin/activity/:id
 * Delete a single activity log entry.
 */
const deleteActivityLogItem = async (req, res) => {
  try {
    const { id } = req.params;
    const deleted = await ActivityLog.findByIdAndDelete(id);

    if (!deleted) {
      return errorResponse(res, 'Activity log entry not found', 404);
    }

    return successResponse(res, { deletedId: id }, 'Activity log entry deleted');
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// ══════════════════════════════════════════════════════
// PLATFORM SETTINGS
// ══════════════════════════════════════════════════════

/**
 * GET /api/admin/settings
 */
const getSettings = async (req, res) => {
  try {
    const settings = await PlatformSettings.getSettings();
    return successResponse(res, { settings });
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * PUT /api/admin/settings
 */
const updateSettings = async (req, res) => {
  try {
    const settings = await PlatformSettings.getSettings();
    const allowed = ['platformName', 'supportEmail', 'defaultCurrency',
      'features', 'rateLimits', 'maintenanceMessage'];

    allowed.forEach(key => {
      if (req.body[key] !== undefined) {
        if (typeof req.body[key] === 'object' && !Array.isArray(req.body[key])) {
          // Deep merge for nested objects like 'features'
          settings[key] = { ...settings[key], ...req.body[key] };
        } else {
          settings[key] = req.body[key];
        }
      }
    });

    settings.lastUpdatedBy = req.admin._id;
    await settings.save();

    await writeLog(req.admin, 'update_settings', 'settings',
      `${req.admin.name} updated platform settings`
    );

    return successResponse(res, { settings }, 'Settings updated');
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// ══════════════════════════════════════════════════════
// MAINTENANCE
// ══════════════════════════════════════════════════════

/**
 * GET /api/admin/maintenance/stats
 * Database record counts for the maintenance page.
 */
const getMaintenanceStats = async (req, res) => {
  try {
    const [users, txs, books, cats, notifs, logs] = await Promise.all([
      User.countDocuments(),
      Transaction.countDocuments({ isDeleted: false }),
      RecordBook.countDocuments({ isArchived: false }),
      Category.countDocuments(),
      Notification.countDocuments(),
      ActivityLog.countDocuments()
    ]);

    return successResponse(res, { counts: { users, transactions: txs, books, categories: cats, notifications: notifs, activityLogs: logs } });
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * DELETE /api/admin/maintenance/transactions
 * Clear all transactions (superadmin only).
 */
const clearAllTransactions = async (req, res) => {
  try {
    const result = await Transaction.deleteMany({});
    await writeLog(req.admin, 'delete', 'data', `${req.admin.name} cleared all ${result.deletedCount} transactions`);
    return successResponse(res, { deleted: result.deletedCount }, 'All transactions cleared');
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * GET /api/admin/maintenance/export
 * Export full platform backup as JSON.
 */
const exportPlatformData = async (req, res) => {
  try {
    const [users, txs, books, cats, notifs] = await Promise.all([
      User.find().select('-passwordHash -verificationToken -resetPasswordToken'),
      Transaction.find(),
      RecordBook.find(),
      Category.find(),
      Notification.find()
    ]);

    const backup = {
      exportedAt: new Date().toISOString(),
      exportedBy: req.admin.name,
      version: '1.0',
      users, transactions: txs, books: books,
      categories: cats, notifications: notifs
    };

    await writeLog(req.admin, 'export', 'data', `${req.admin.name} exported full platform backup`);

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="sme-backup-${Date.now()}.json"`);
    return res.status(200).json(backup);
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// ══════════════════════════════════════════════════════
// ADMIN MANAGEMENT (superadmin manages other admins)
// ══════════════════════════════════════════════════════

/**
 * GET /api/admin/admins
 */
const listAdmins = async (req, res) => {
  try {
    const admins = await Admin.find().sort({ createdAt: -1 });
    return successResponse(res, { admins: admins.map(a => a.toPublicJSON()) });
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * POST /api/admin/admins
 * Create a new admin account (superadmin only).
 */
const createAdmin = async (req, res) => {
  try {
    const { name, email, password, role } = req.body;

    if (!name || !email || !password) {
      return errorResponse(res, 'Name, email and password are required');
    }

    const exists = await Admin.findOne({ email: email.toLowerCase() });
    if (exists) return errorResponse(res, 'An admin with this email already exists');

    const admin = await Admin.create({
      name, email,
      passwordHash: password,
      role: role || 'moderator'
    });

    await writeLog(req.admin, 'register', 'user',
      `${req.admin.name} created new admin account for "${name}" (${role || 'moderator'})`
    );

    return successResponse(res, { admin: admin.toPublicJSON() }, 'Admin account created', 201);
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

/**
 * DELETE /api/admin/admins/:id
 * Remove an admin account (cannot delete yourself).
 */
const deleteAdmin = async (req, res) => {
  try {
    if (req.params.id === req.admin._id.toString()) {
      return errorResponse(res, 'You cannot delete your own admin account');
    }

    const admin = await Admin.findByIdAndDelete(req.params.id);
    if (!admin) return errorResponse(res, 'Admin not found', 404);

    await writeLog(req.admin, 'delete', 'user',
      `${req.admin.name} deleted admin account "${admin.name}"`
    );

    return successResponse(res, null, 'Admin account deleted');
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// ══════════════════════════════════════════════════════
// ALL TRANSACTIONS (ADMIN VIEW)
// ══════════════════════════════════════════════════════

/**
 * GET /api/admin/transactions
 * All platform transactions, enriched with user info.
 */
const getAllTransactions = async (req, res) => {
  try {
    const { type, paymentMethod, from, to, search } = req.query;
    const { page, limit } = pageParams(req.query, 30);

    const filter = { isDeleted: false };
    if (type) filter.type = type;
    if (paymentMethod) filter.paymentMethod = paymentMethod;
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = new Date(from);
      if (to) filter.date.$lte = new Date(to);
      if ([filter.date.$gte, filter.date.$lte].some(d => d && isNaN(d.getTime()))) {
        return errorResponse(res, 'Invalid date', 400);
      }
    }

    // Search covers the description, the category and the owner's name, business or email
    if (search) {
      const rx = { $regex: escapeRegex(String(search).slice(0, 100)), $options: 'i' };
      const owners = await User.find({ $or: [{ fullName: rx }, { businessName: rx }, { email: rx }] })
        .select('_id').limit(500).lean();
      filter.$or = [{ description: rx }, { category: rx }, { userId: { $in: owners.map(o => o._id) } }];
    }

    const [transactions, total] = await Promise.all([
      Transaction.find(filter)
        .sort({ date: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate('userId', 'fullName businessName email')
        .lean(),
      Transaction.countDocuments(filter)
    ]);

    return successResponse(res, {
      transactions,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }
    });
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

// DELETE /api/admin/maintenance/users  (superadmin)  removes every user account and all of their data
const deleteAllUsers = async (req, res) => {
  try {
    const ids = (await User.find().select('_id').lean()).map(u => u._id);
    const [, , , , users] = await Promise.all([
      Transaction.deleteMany({ userId: { $in: ids } }),
      RecordBook.deleteMany({ userId: { $in: ids } }),
      Category.deleteMany({ userId: { $in: ids } }),
      Notification.deleteMany({ targetUserId: { $in: ids } }),
      User.deleteMany({ _id: { $in: ids } })
    ]);
    await writeLog(req.admin, 'delete', 'user', `${req.admin.name} deleted all ${users.deletedCount} user accounts`);
    return successResponse(res, { deleted: users.deletedCount }, 'All users deleted');
  } catch (error) {
    return errorResponse(res, error.message, 500);
  }
};

module.exports = {
  lastMonths, deleteAllUsers,

  // Auth
  adminLogin, getAdminProfile, updateAdminProfile,

  // Users
  getAllUsers, getUserDetail, toggleSuspendUser,
  deleteUser, resetUserData,

  // Notifications
  sendNotification, getNotifications, getUserNotifications,
  clearNotifications, deleteNotificationItem,

  // Analytics
  getOverviewStats, getRegistrationTrend, getTransactionAnalytics,

  // Activity log
  getActivityLog, clearActivityLog, deleteActivityLogItem,

  // Settings
  getSettings, updateSettings,

  // Maintenance
  getMaintenanceStats, clearAllTransactions, exportPlatformData,

  // Admin management
  listAdmins, createAdmin, deleteAdmin,

  // Transactions
  getAllTransactions
};
