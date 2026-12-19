'use strict';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

module.exports = async function verifyTurnstile(req, res, next) {
  // Always skip in development
  if (process.env.NODE_ENV !== 'production') {
    console.log('[Turnstile] Skipped — development mode');
    return next();
  }

  try {
    const token = req.body?.turnstileToken;
    if (!token) {
      return res.status(400).json({ success: false, message: 'Please complete the bot check.' });
    }

    // Strip spaces, new lines and stray quotes that sneak in when pasting
    const secret = (process.env.TURNSTILE_SECRET_KEY || '').trim().replace(/^["']|["']$/g, '');
    if (!secret) {
      console.error('[Turnstile] TURNSTILE_SECRET_KEY is not set on this server');
      return res.status(500).json({ success: false, message: 'Bot verification is not configured' });
    }

    const form = new URLSearchParams();
    form.append('secret', secret);
    form.append('response', token);
    form.append('remoteip', req.ip);

    const r = await fetch(VERIFY_URL, { method: 'POST', body: form });
    const data = await r.json();

    if (!data.success) {
      console.warn('[Turnstile] failed:', data['error-codes'], `(secret length ${secret.length}, starts ${secret.slice(0, 6)}…)`);
      return res.status(403).json({ success: false, message: 'Bot check failed. Please try again.' });
    }

    delete req.body.turnstileToken;
    return next();
  } catch (err) {
    console.error('[Turnstile] verify error:', err.message);
    return res.status(500).json({ success: false, message: 'Bot verification unavailable' });
  }
};
