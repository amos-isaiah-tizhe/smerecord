'use strict';
const rateLimit = require('express-rate-limit');

const mkLimit = (max, message) => rateLimit({
  windowMs: 15 * 60 * 1000, max,
  standardHeaders: true, legacyHeaders: false,
  message: { success: false, message },
});

// Strict limits apply only where someone could guess passwords or send email.
// Mount before the routers.
module.exports = function applyRateLimits(app) {
  app.use(mkLimit(300, 'Too many requests. Please slow down.'));
  app.use([
    '/api/auth/login', '/api/auth/register', '/api/auth/resend-verification', '/api/auth/forgot-password',
    '/api/auth/reset-password', '/api/auth/me/password',
  ], mkLimit(20, 'Too many auth attempts.'));
  app.use('/api/admin/auth/login', mkLimit(10, 'Too many admin attempts.'));
};
