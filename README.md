# SME Record

A business ledger for small and medium businesses, built by **OneXportal**. It records every
money in and money out, and shows the totals in seconds.

One Node.js service does everything: it serves the pages in `frontend/` and the JSON API under
`/api/*`, and stores data in **MongoDB Atlas**.

**Stack:** Node.js 18+, Express 4, Mongoose 8, plain HTML/JavaScript frontend.
**Email:** Resend or Brevo over HTTPS. **Bot check:** Cloudflare Turnstile.

---

## What it does

- Record books (one per business or purpose) with their own currency and opening cash and bank balances.
- Income and expenses with categories, sub-categories, payment method and date.
- A transaction can be **edited or deleted for 24 hours after it is saved**, then it is read-only.
- Dashboard (totals for today, this week, this month or all time), reports, CSV export, JSON backup.
- Cash on Hand = opening cash + cash received - cash spent. Bank, POS, mobile money and cheques count as bank.
- Sign-up checks the email address and business name, then the account opens only after the emailed link is clicked.
  Accounts that never verify are removed after `UNVERIFIED_TTL_DAYS` (7) days.
- Changing a password signs the user out everywhere and sends a notice email.
- Admin panel (`/admin.html`) with users, transactions, analytics, notifications, activity log and maintenance tools.

---

## Run it on your computer (Windows PowerShell)

```powershell
npm install
Copy-Item .env.example .env      # then open .env and fill in MONGO_URI and the two secrets
npm run dev                      # http://localhost:5000
```

Create the first admin account once:

```powershell
npm run seed
```

On your computer the bot check and verification email are skipped (`NODE_ENV=development`).

### Tests

```powershell
npm i -D mingo                   # once: lets the totals tests run
npm test
```

The tests use a fake database and fake email, so they need no MongoDB and no internet.
They do not replace a real check on the live site (see the checklist below).

---

## Deploy on Render

Build command `npm install`, start command `npm start`, health check `/health`.
Set these under **Environment**:

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `MONGO_URI` | your Atlas connection string |
| `JWT_SECRET`, `ADMIN_JWT_SECRET` | two different long random strings |
| `CLIENT_URL` | the live address, e.g. `https://smerecord-ae5l.onrender.com` |
| `RESEND_API_KEY` (or `BREVO_API_KEY`) | key from your email provider |
| `EMAIL_FROM` | e.g. `SME Record <noreply@yourdomain.com>` on a domain verified with the provider |
| `SUPPORT_EMAIL` | an address you control |
| `TURNSTILE_SECRET_KEY` | secret of your Turnstile widget |
| `TURNSTILE_SITE_KEY` | site key of the **same** widget (optional, otherwise the key in the HTML pages is used) |
| `TURNSTILE_HOSTNAMES` | every address people use, e.g. `smerecord-ae5l.onrender.com` |

The widget's own hostname list in Cloudflare must contain the same addresses.
All variables are listed in `.env.example`.

### After every deploy

1. Check the Render log for `📧 Email provider: resend` and `🔑 Turnstile site key…`.
2. Register a new account with a real email, click the link, log in.
3. Add a transaction, edit it, and check the dashboard totals.
4. Change a password and check that you are signed out and get the notice email.

Pages, scripts and styles are revalidated on every visit, so a deploy never leaves a browser with a mix of old
and new files. Do one hard refresh (`Ctrl+F5`) right after a deploy that changes the shared scripts.

---

## Project layout

```
smerecord/
├── package.json  .env.example  render.yaml
├── backend/
│   ├── app.js                 server start-up, security headers, routes
│   ├── config/db.js           MongoDB connection
│   ├── models/                User, Admin, RecordBook, Transaction, Category, Notification, ActivityLog, PlatformSettings
│   ├── controllers/           auth, admin, transaction, reports
│   ├── routes/                /api/auth /api/books /api/transactions /api/categories /api/reports /api/admin/*
│   ├── middleware/            auth, adminAuth, rateLimits, verifyTurnstile, siteKeyPages, staticFiles, validate
│   ├── utils/                 mailer, emailCheck, businessName, cleanup, helpers
│   ├── scripts/               seed.js (first admin), send-test-email.js
│   └── tests/                 automated tests
└── frontend/                  index, auth, dashboard, admin, forgot/reset/verify pages, api.js, css/, js/
```

## Things worth knowing

- **Rate limits** are kept in memory per server process, which is why the server runs as one process by default
  (`WORKERS=1`). Set `WORKERS=2` or more only on a plan with several dedicated CPUs.
- **Test your email setup** with `node backend/scripts/send-test-email.js you@example.com`.
- **Admin totals** add amounts from all record books together, whatever their currency.
- **Delete after 24 hours** is blocked, but "Clear all data" in Settings (password required) removes everything.
