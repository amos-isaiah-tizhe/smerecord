'use strict';

// ── PROCESSES ────────────────────────────────────────────────────────────────
// The server runs as ONE process by default. That is what a small hosting plan wants:
// every extra process uses its own memory, and the in-memory rate limits would be counted
// separately by each one. If you move to a plan with several dedicated CPU cores, set
// WORKERS=2 (or more) and the server starts that many worker processes.
// ─────────────────────────────────────────────────────────────────────────────
const cluster = require('cluster');

require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const WORKERS = Math.max(1, parseInt(process.env.WORKERS, 10) || 1);

// Start-up messages (printed once, by whichever process starts first)
const logStartup = () => {
  const siteKey = (process.env.TURNSTILE_SITE_KEY || '').trim();
  console.log(siteKey
    ? `🔑 Turnstile site key comes from the environment: ${siteKey.slice(0, 10)}…${siteKey.slice(-4)}`
    : '🔑 Turnstile site key comes from the HTML pages (TURNSTILE_SITE_KEY is not set)');
  if (process.env.NODE_ENV === 'production' && !process.env.TURNSTILE_HOSTNAMES) {
    console.warn('⚠️  TURNSTILE_HOSTNAMES is not set: bot-check tokens are not checked against your website name.');
  }

  const provider = require('./utils/mailer').getProvider();
  if (provider === 'none' && process.env.NODE_ENV === 'production') {
    console.warn('⚠️  No email provider configured: verification and reset emails cannot be sent.');
  } else {
    console.log(`📧 Email provider: ${provider}`);
  }
};

if (WORKERS > 1 && cluster.isPrimary) {
  logStartup();
  console.log(`\n🔀 Starting ${WORKERS} worker processes (WORKERS=${WORKERS})`);

  for (let i = 0; i < WORKERS; i++) {
    cluster.fork();
  }

  // If a worker crashes for any reason, log it and immediately restart it
  // so the server never goes down due to one bad request
  const PORT_IN_USE = 98; // exit code a worker uses when the port is taken
  let stopping = false;

  cluster.on('exit', (worker, code, signal) => {
    if (stopping) return;
    if (code === PORT_IN_USE) {
      // Restarting cannot fix this, so print one message and stop
      stopping = true;
      const port = parseInt(process.env.PORT, 10) || 5000;
      console.error(`\n❌ Port ${port} is already in use. Stop the other program using it, or change PORT in .env.`);
      process.exit(1);
    }
    console.warn(`⚠️  Worker ${worker.process.pid} exited (${signal || code}). Restarting...`);
    cluster.fork();
  });

  cluster.on('online', (worker) => {
    console.log(`✅ Worker ${worker.process.pid} online`);
  });

} else {
  // ── THE APP — runs in this process (or in each worker when WORKERS > 1) ───
  if (!cluster.isWorker) logStartup();

// Fail fast if required env vars are missing
const required = ['MONGO_URI', 'JWT_SECRET', 'ADMIN_JWT_SECRET'];
for (const key of required) {
  if (!process.env[key]) {
    console.error(`❌ Missing required env variable: ${key}`);
    process.exit(1);
  }
}

const express       = require('express');
const cors          = require('cors');
const helmet        = require('helmet');
const mongoSanitize = require('express-mongo-sanitize');
const hpp           = require('hpp');
const morgan        = require('morgan');
const compression   = require('compression');
const cookieParser  = require('cookie-parser');
const path          = require('path');

const connectDB = require('./config/db');
const app       = express();

app.set('trust proxy', 1);

// ── CORS ──────────────────────────────────────────────────────────────────────
// Dev: localhost:5000 (direct)
// Prod: allow CLIENT_URL only
const devOrigins = [
  'http://localhost:5000',
  'http://127.0.0.1:5000',
];

app.use(cors({
  origin(origin, cb) {
    if (!origin) return cb(null, true);
    if (process.env.NODE_ENV === 'production') {
      const allowed = [process.env.CLIENT_URL, process.env.RENDER_EXTERNAL_URL].filter(Boolean);
      return cb(null, allowed.includes(origin));
    }
    return cb(null, devOrigins.includes(origin));
  },
  methods:        ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials:    true,
}));

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],

      scriptSrc: [
        "'self'",
        "https://challenges.cloudflare.com",
        "https://cdnjs.cloudflare.com",
        "https://cdn.jsdelivr.net",
      ],

      scriptSrcAttr: ["'none'"],

      frameSrc: [
        "https://challenges.cloudflare.com"
      ],

      styleSrc: [
        "'self'",
        "'unsafe-inline'",
        "https://cdnjs.cloudflare.com",
        "https://fonts.googleapis.com",
      ],

      fontSrc: [
        "'self'",
        "https://cdnjs.cloudflare.com",
        "https://fonts.gstatic.com",
        "data:",
      ],

      imgSrc: [
        "'self'",
        "data:",
        "https:",
      ],

      connectSrc: [
        "'self'",
        "https://challenges.cloudflare.com",
        "https://cdn.jsdelivr.net",
      ],

      frameAncestors: ["'none'"],
    },
  },

  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true,
  },
}));
app.use(mongoSanitize());
app.use(hpp());
// Compression is only useful in production; Render's CDN handles gzip on the
// edge anyway. In dev, skipping it keeps responses faster to inspect.
if (process.env.NODE_ENV === 'production') {
  app.use(compression());
}
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
app.use(cookieParser());

// ── RATE LIMITS ───────────────────────────────────────────────────────────────
require('./middleware/rateLimits')(app);

// ── ROUTES ────────────────────────────────────────────────────────────────────
app.use('/api/auth',         require('./routes/auth'));
app.use('/api/books',                                                   require('./routes/books'));
app.use('/api/transactions',                                            require('./routes/transactions'));
app.use('/api/categories',                                              require('./routes/categories'));
app.use('/api/reports',                                                 require('./routes/reports'));
app.use('/api/admin/auth',   require('./routes/adminAuth'));
app.use('/api/admin',                                                   require('./routes/admin'));

// ── HEALTH CHECK ──────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => res.json({ ok: true, ts: Date.now() }));

// ── SERVE FRONTEND (same origin in dev AND prod) ─────────────────────────────
// Express serves the static SPA so the laptop dev workflow uses one port (5000)
// and frontend/api.js can hit "/api" relatively.
{
  const fp = path.join(__dirname, '../frontend');
  app.use(require('./middleware/siteKeyPages')(fp));
  app.use(require('./middleware/staticFiles')(fp));
  // SPA fallback — skip /api and /health so API 404s stay JSON
  app.get(/^(?!\/api|\/health).*$/, (_req, res) =>
    res.sendFile(path.join(fp, 'index.html'))
  );
}

// ── 404 ───────────────────────────────────────────────────────────────────────
app.use('/api/*', (req, res) =>
  res.status(404).json({ success: false, message: `Not found: ${req.method} ${req.originalUrl}` })
);

// ── ERROR HANDLER ─────────────────────────────────────────────────────────────
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  console.error('[Error]', err.message);
  if (err.name === 'ValidationError')
    return res.status(400).json({ success: false, message: Object.values(err.errors).map(e => e.message).join(', ') });
  if (err.code === 11000)
    return res.status(400).json({ success: false, message: `${Object.keys(err.keyValue || {})[0] || 'Field'} already exists` });
  if (err.name === 'JsonWebTokenError')
    return res.status(401).json({ success: false, message: 'Invalid token' });
  if (err.name === 'TokenExpiredError')
    return res.status(401).json({ success: false, message: 'Session expired. Please log in again.' });
  if (err.name === 'CastError')
    return res.status(400).json({ success: false, message: 'Invalid ID format' });
  res.status(err.status || 500).json({
    success: false,
    message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message,
  });
});

// ── START ─────────────────────────────────────────────────────────────────────
const PORT = parseInt(process.env.PORT, 10) || 5000;

(async () => {
  await connectDB();

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n✅ API → http://localhost:${PORT}`);

    if (process.env.NODE_ENV !== 'production') {
      console.log(`🌐 API → http://localhost:${PORT}`);
    }
  });

  require('./utils/cleanup').startCleanupSchedule();

  server.on('error', err => {
    if (err.code === 'EADDRINUSE') process.exit(98);
    throw err;
  });

  const stop = sig =>
    server.close(() => {
      console.log(`\n${sig} — stopped`);
      process.exit(0);
    });

  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
})();

} // end else (the app)
