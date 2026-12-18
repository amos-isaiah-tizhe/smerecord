'use strict';
// Usage: node backend/scripts/send-test-email.js you@example.com
// Sends one test email with your .env settings and prints the exact error if it fails.
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const { getProvider, sendEmail } = require('../utils/mailer');

const to = process.argv[2];
if (!to) { console.error('Give an address: node backend/scripts/send-test-email.js you@example.com'); process.exit(1); }

console.log('Provider:', getProvider(), '| From:', process.env.EMAIL_FROM || '(not set)');
sendEmail({ to, subject: 'SME Record test email', html: '<p>If you can read this, email sending works.</p>' })
  .then(() => console.log('Sent. Check the inbox and spam folder of', to))
  .catch(err => { console.error('FAILED:', err.message); process.exit(1); });
