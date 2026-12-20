'use strict';
const dns = require('dns').promises;

// Short built-in list of throwaway-mail domains. Add more with DISPOSABLE_DOMAINS=a.com,b.com
const DISPOSABLE = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'sharklasers.com', '10minutemail.com',
  '10minutemail.net', 'tempmail.com', 'temp-mail.org', 'tempmailo.com', 'yopmail.com', 'trashmail.com',
  'getnada.com', 'throwawaymail.com', 'maildrop.cc', 'dispostable.com', 'fakeinbox.com', 'mintemail.com',
  'moakt.com', 'mohmal.com', 'emailondeck.com', 'spamgourmet.com', 'burnermail.io', 'discard.email',
  'tempinbox.com', 'mailnesia.com', 'mytemp.email', 'inboxkitten.com', 'mailcatch.com', 'tmpmail.org',
  'tempr.email', 'fakemail.net', 'trashmail.net', '33mail.com', 'anonaddy.me',
]);

// Common typos of big providers
const TYPOS = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gmail.co': 'gmail.com',
  'gmail.con': 'gmail.com', 'gnail.com': 'gmail.com', 'yaho.com': 'yahoo.com', 'yahooo.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com', 'hotmial.com': 'hotmail.com', 'hotmail.con': 'hotmail.com', 'outlok.com': 'outlook.com',
  'outlook.con': 'outlook.com',
};

const isDnsMissing = err => ['ENOTFOUND', 'ENODATA'].includes(err && err.code);

const withTimeout = (promise, ms) =>
  Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), ms))]);

// Does the domain accept mail? Only a definite "no such domain / no records" counts
// as a failure. A DNS hiccup must never stop a real customer from signing up.
const domainCanReceiveMail = async (domain, resolver = dns) => {
  try {
    const mx = await withTimeout(resolver.resolveMx(domain), 3000);
    if (mx && mx.length) return true;
  } catch (err) {
    if (!isDnsMissing(err)) return true;
  }
  try {            // no MX record: mail falls back to the domain's own address
    const a = await withTimeout(resolver.resolve4(domain), 3000);
    return a.length > 0;
  } catch (err) {
    return !isDnsMissing(err);
  }
};

const checkEmail = async (raw, resolver = dns) => {
  const email = String(raw || '').trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return { ok: false, email, message: 'Please enter a valid email address.' };
  }
  const domain = email.split('@')[1];
  if (TYPOS[domain]) {
    return { ok: false, email, message: `Did you mean ${email.split('@')[0]}@${TYPOS[domain]}?`, suggestion: `${email.split('@')[0]}@${TYPOS[domain]}` };
  }
  const extra = (process.env.DISPOSABLE_DOMAINS || '').split(',').map(d => d.trim().toLowerCase()).filter(Boolean);
  if (DISPOSABLE.has(domain) || extra.includes(domain)) {
    return { ok: false, email, message: 'Temporary email addresses are not allowed. Please use your real email.' };
  }
  if (!(await domainCanReceiveMail(domain, resolver))) {
    return { ok: false, email, message: `We could not find a mail server for "${domain}". Please check the spelling.` };
  }
  return { ok: true, email };
};

module.exports = { checkEmail, domainCanReceiveMail };
