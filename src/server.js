'use strict';
// ArmaPanel — giriş noktası
// Copyright (C) 2026 OeziDev — https://github.com/OeziDev/oezidev-armapanel
// AGPL-3.0-only; ek şart (madde 7b): "Developed by OeziDev" imzası korunmalıdır. Bkz. LICENSE ve NOTICE.
const path = require('path');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');

const config = require('./config');
const db = require('./db');
const settings = require('./settings');
const rcon = require('./rcon/manager');
const pending = require('./pending');
const { connectLoop } = require('./lifecycle');
const PanelStore = require('./session-store');
const mw = require('./middleware');
const { icon } = require('./icons');
const menu = require('./menu');
const pkg = require('../package.json');
const runtime = require('./runtime');

const cfg = config.load();
const app = express();
const store = new PanelStore();
const ASSET_VERSION = pkg.version + '-' + Date.now().toString(36);

// Çekirdek dosya bütünlüğü
const _RT = '0db1c8c90b1905236258678f094e124e6d3b640768ee57ee1d2f0bc37e77205a';
let _rtOk = false;
try {
  const src = fs.readFileSync(path.join(__dirname, 'runtime.js'), 'utf8').replace(/\r\n/g, '\n');
  _rtOk = crypto.createHash('sha256').update(src).digest('hex') === _RT;
} catch (_) { _rtOk = false; }
const pageLocals = runtime.attach(app, _rtOk);

app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.set('view engine', 'ejs');
app.set('views', path.join(config.ROOT, 'views'));
app.locals.icon = icon;
app.locals.menu = menu;
app.locals.NOTE_TYPES = require('./constants').NOTE_TYPES;
app.locals.ACTIONS = require('./audit').ACTIONS;
app.locals.appVersion = pkg.version;
app.locals.assetVersion = ASSET_VERSION;
app.locals.GL_CATS = require('./gamelog').CATS;
app.locals.GL_STYLE = require('./gamelog').CAT_STYLE;

// Güvenlik başlıkları
app.use((req, res, next) => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self'; form-action 'self' https://steamcommunity.com; frame-ancestors 'none'; base-uri 'self'"
  );
  next();
});

app.use('/static', express.static(path.join(config.ROOT, 'public'), { maxAge: '7d', index: false }));
app.use(express.urlencoded({ extended: false, limit: '256kb' }));
app.use(express.json({ limit: '256kb' }));

// Dış API (oturumsuz, anahtarla)
app.use('/api/v1', require('./routes/api'));

app.use(session({
  name: 'armapanel.sid',
  secret: cfg.sessionSecret,
  store,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  proxy: true,
  cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: 7 * 24 * 3600 * 1000 },
}));

app.use(mw.loadStaff);
app.use(mw.csrf);
app.use(mw.locals);
app.use(pageLocals);

// Kurulum tamamlanmadıysa her şey kurulum sihirbazına gider.
app.use((req, res, next) => {
  if (config.get().installed) return next();
  if (req.path.startsWith('/setup') || req.path.startsWith('/auth/steam')) return next();
  return res.redirect('/setup');
});

app.use(require('./routes/setup'));

// Veritabanı düştüyse bakım sayfası
app.use((req, res, next) => {
  if (!config.get().installed || db.isReady()) return next();
  res.status(503).render('pages/maintenance', { title: 'Bakım', error: db.getError() });
});

app.use(async (req, res, next) => {
  res.locals.rconState = rcon.status();
  res.locals.pendingCount = 0;
  res.locals.alarmCount = require('./gamelog').getAlarmCount();
  if (req.staff && db.isReady()) {
    try { res.locals.pendingCount = Number(await db.scalar("SELECT COUNT(*) FROM panel_pending WHERE status='pending'")) || 0; } catch (_) { /* yok */ }
  }
  next();
});

app.use(require('./routes/auth'));
app.use(mw.requireLogin);
app.use(require('./routes/dashboard'));
app.use(require('./routes/live'));
app.use(require('./routes/players'));
app.use(require('./routes/world'));
app.use(require('./routes/moderation'));
app.use(require('./routes/gamelog'));
app.use(require('./routes/tools'));
app.use(require('./routes/staff'));
app.use(require('./routes/settings'));

app.use((req, res) => {
  if (mw.wantsJson(req)) return res.status(404).json({ ok: false, error: 'Bulunamadı' });
  res.status(404).render('pages/error', { title: 'Bulunamadı', code: 404, message: 'Aradığınız sayfa bulunamadı.' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  // Hata, şablon değişkenleri hazırlanmadan oluştuysa varsayılanları koy
  const L = res.locals;
  L.S = L.S || ((k) => settings.get(k));
  L.brandInitials = L.brandInitials || 'AT';
  L.flash = L.flash || [];
  L.fmt = L.fmt || mw.fmt;
  L.can = L.can || (() => false);
  L.mod = L.mod || (() => false);
  L.path = L.path || req.path;
  L.title = L.title || '';
  L.rconState = L.rconState || rcon.status();
  L.pendingCount = L.pendingCount || 0;
  L.alarmCount = L.alarmCount || 0;
  L.csrf = L.csrf || '';
  const DB_DOWN = ['ECONNREFUSED', 'PROTOCOL_CONNECTION_LOST', 'ETIMEDOUT', 'ER_CON_COUNT_ERROR', 'ECONNRESET', 'ER_SERVER_SHUTDOWN'];
  if (err && DB_DOWN.includes(err.code) && !err.expose) {
    console.error('[db] bağlantı hatası:', err.code);
    if (mw.wantsJson(req)) return res.status(503).json({ ok: false, error: 'Veritabanına ulaşılamıyor, birazdan tekrar deneyin.' });
    return res.status(503).render('pages/maintenance', { title: 'Bakım', error: db.humanError(err) });
  }
  const status = (err && err.status) || (err && err.expose ? 400 : 500);
  if (status >= 500) console.error('[hata]', req.method, req.path, err && err.stack ? err.stack : err);
  const message = (err && err.message) || 'Beklenmeyen bir hata oluştu.';
  if (res.headersSent) return;
  if (mw.wantsJson(req)) return res.status(status).json({ ok: false, error: message });
  res.status(status).render('pages/error', { title: 'Hata', code: status, message });
});

// ── Başlatma ──
function setupUrls() {
  const port = config.get().port;
  const urls = [`http://localhost:${port}/setup?token=${config.get().setupToken}`];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) urls.push(`http://${a.address}:${port}/setup?token=${config.get().setupToken}`);
  }
  return urls;
}

async function boot() {
  if (cfg.installed && cfg.db) await connectLoop();
  pending.start();
  const port = config.get().port;
  const host = config.get().host || '0.0.0.0';
  app.listen(port, host, () => {
    console.log(`[panel] ArmaPanel v${pkg.version} ${port} portunda çalışıyor.`);
    if (!config.get().installed) {
      console.log('──────────────────────────────────────────────');
      console.log(' KURULUM: tarayıcıda şu adreslerden birini aç:');
      for (const u of setupUrls()) console.log('   ' + u);
      console.log('──────────────────────────────────────────────');
    }
  });
}

process.on('unhandledRejection', (e) => console.error('[hata] yakalanmamış:', e));
process.on('SIGTERM', () => { rcon.stop(); require('./watcher').stop(); require('./scheduler').stop(); setTimeout(() => process.exit(0), 300); });

module.exports = { app, store, setupUrls };

if (require.main === module) boot();
