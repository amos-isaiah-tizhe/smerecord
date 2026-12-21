'use strict';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const allowedHostnames = () =>
  (process.env.TURNSTILE_HOSTNAMES || '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean);

let warnedNoHostnames = false;

// Usage: verifyTurnstile('login')
// Cloudflare confirms the token is genuine. We also confirm it was created on one of OUR
// pages (hostname) and by the right form (action), so a token earned on another site, or on
// a different form of ours, cannot be replayed here.
const verifyTurnstile = expectedAction => async (req, res, next) => {
  // Always skip in development
  if (process.env.NODE_ENV !== 'production') {
    console.log('[Turnstile] Skipped — development mode');
    return next();
  }

  const refuse = (why, extra = '') => {
    console.warn(`[Turnstile] refused (${why})${extra ? ' ' + extra : ''}`);
    return res.status(403).json({ success: false, message: 'Bot check failed. Please try again.' });
  };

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

    const r = await fetch(VERIFY_URL, { method: 'POST', body: form, signal: AbortSignal.timeout(10000) });
    const data = await r.json();

    if (!data.success) {
      console.warn('[Turnstile] failed:', data['error-codes'], `(secret length ${secret.length}, starts ${secret.slice(0, 6)}…)`);
      return res.status(403).json({ success: false, message: 'Bot check failed. Please try again.' });
    }

    // Which website was the widget on?
    const hostname = String(data.hostname || '').toLowerCase();
    const allowed = allowedHostnames();
    if (allowed.length) {
      if (!allowed.includes(hostname)) return refuse('wrong hostname', `"${hostname}" is not in TURNSTILE_HOSTNAMES`);
    } else if (!warnedNoHostnames) {
      warnedNoHostnames = true;
      console.warn(`[Turnstile] TURNSTILE_HOSTNAMES is not set, so the website name is not being checked. ` +
        `This token came from "${hostname}". Set TURNSTILE_HOSTNAMES=${hostname} to switch the check on.`);
    }

    // Which form was it? (A page without an action label, such as a stale cached one, is still accepted.)
    if (expectedAction && data.action && data.action !== expectedAction) {
      return refuse('wrong form', `expected "${expectedAction}", got "${data.action}"`);
    }

    delete req.body.turnstileToken;
    return next();
  } catch (err) {
    console.error('[Turnstile] verify error:', err.message);
    return res.status(500).json({ success: false, message: 'Bot verification unavailable' });
  }
};

module.exports = verifyTurnstile;
