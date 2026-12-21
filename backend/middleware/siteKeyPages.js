'use strict';
const fs = require('fs');
const path = require('path');

// The Turnstile site key appears on three widgets (login, register, forgot password).
// If TURNSTILE_SITE_KEY is set, it is written into those pages when they are served, so the
// key lives in one place (the environment) instead of in the HTML files.
// If it is not set, the pages are served exactly as they are.
const PAGES = {
  '/auth': 'auth.html', '/auth.html': 'auth.html',
  '/forgot-password': 'forgot-password.html', '/forgot-password.html': 'forgot-password.html',
};
const KEY_PATTERN = /^0x[A-Za-z0-9_-]{10,60}$/;

module.exports = dir => (req, res, next) => {
  const file = PAGES[req.path];
  const key = (process.env.TURNSTILE_SITE_KEY || '').trim();
  if (req.method !== 'GET' || !file || !KEY_PATTERN.test(key)) return next();

  fs.readFile(path.join(dir, file), 'utf8', (err, html) => {
    if (err) return next();
    res.set('Cache-Control', 'no-cache').type('html')
      .send(html.replace(/data-sitekey="[^"]*"/g, `data-sitekey="${key}"`));
  });
};
