'use strict';
// Web kurulum sihirbazı: veritabanı → RCON → panel ayarları → Steam ile süper admin.
// Sadece kurulum anahtarını (setup token) bilen kişi açabilir.
const express = require('express');
const crypto = require('crypto');
const config = require('../config');
const db = require('../db');
const settings = require('../settings');
const rcon = require('../rcon/manager');
const legacy = require('../legacy');
const { BattlEyeClient } = require('../rcon/battleye');
const { RconManager } = require('../rcon/manager');
const { initDb } = require('../lifecycle');
const mw = require('../middleware');

const router = express.Router();
const limiter = mw.rateLimit({ windowMs: 10 * 60 * 1000, max: 60, message: 'Çok fazla deneme. 10 dakika sonra tekrar deneyin.' });

function tokenOk(t) {
  const real = config.get().setupToken || '';
  const a = Buffer.from(String(t || ''));
  const b = Buffer.from(real);
  return real && a.length === b.length && crypto.timingSafeEqual(a, b);
}

function guard(req, res, next) {
  if (config.get().installed) return res.redirect('/');
  if (!req.session.setupOk) {
    if (mw.wantsJson(req)) return res.status(403).json({ ok: false, error: 'Kurulum anahtarı gerekli.' });
    return res.redirect('/setup');
  }
  next();
}

function currentStep(req) {
  if (!db.isReady()) return 'db';
  if (!req.session.setupRcon) return 'rcon';
  if (!req.session.setupPanel) return 'panel';
  return 'admin';
}

function cleanDb(body) {
  return {
    host: String(body.host || '').trim(),
    port: parseInt(body.port, 10) || 3306,
    user: String(body.user || '').trim(),
    password: String(body.password || ''),
    database: String(body.database || '').trim(),
  };
}

function altisCheck(tables) {
  const need = ['players', 'vehicles'];
  const nice = ['gangs', 'houses', 'wanted', 'containers'];
  const missing = need.filter((t) => !tables.includes(t));
  return { ok: missing.length === 0, missing, found: [...need, ...nice].filter((t) => tables.includes(t)) };
}

async function rconTest({ host, port, password }) {
  const c = new BattlEyeClient({ host, port, password, timeout: 4000 });
  try {
    await c.connect();
    const text = await c.command('players');
    const players = RconManager.parsePlayers(text);
    return { ok: true, players: players.length };
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    c.close();
  }
}

router.get('/setup', limiter, mw.wrap(async (req, res) => {
  if (config.get().installed) return res.redirect('/');
  if (req.query.token) {
    if (tokenOk(req.query.token)) {
      req.session.setupOk = true;
      return res.redirect('/setup');
    }
    return res.render('pages/setup-token', { title: 'Kurulum', error: 'Kurulum anahtarı yanlış.' });
  }
  if (!req.session.setupOk) return res.render('pages/setup-token', { title: 'Kurulum', error: null });

  const step = req.query.step && ['db', 'rcon', 'panel', 'admin'].includes(req.query.step) && db.isReady() ? req.query.step : currentStep(req);
  const data = { title: 'Kurulum', step, error: req.session.setupError || null, dbcfg: config.get().db || {}, s: null, levels: {}, legacyInfo: null, altis: null };
  req.session.setupError = null;
  if (db.isReady()) {
    data.s = settings.publicView();
    data.levels = settings.detectLevels();
    data.altis = altisCheck(['players', 'vehicles', 'gangs', 'houses', 'wanted', 'containers'].filter((t) => db.hasTable(t)));
    data.legacyInfo = await legacy.available();
  }
  res.render('pages/setup', data);
}));

router.post('/setup/token', limiter, (req, res) => {
  if (config.get().installed) return res.redirect('/');
  if (tokenOk(req.body.token)) {
    req.session.setupOk = true;
    return res.redirect('/setup');
  }
  return res.render('pages/setup-token', { title: 'Kurulum', error: 'Kurulum anahtarı yanlış.' });
});

router.post('/setup/db/test', limiter, guard, mw.wrap(async (req, res) => {
  const d = cleanDb(req.body);
  if (!d.host || !d.user || !d.database) return res.json({ ok: false, error: 'Sunucu, kullanıcı adı ve veritabanı adı zorunlu.' });
  const r = await db.test(d);
  if (r.ok) r.altis = altisCheck(r.tables);
  res.json(r);
}));

router.post('/setup/db', limiter, guard, mw.wrap(async (req, res) => {
  const d = cleanDb(req.body);
  const r = await db.test(d);
  if (!r.ok) {
    req.session.setupError = r.error;
    return res.redirect('/setup?step=db');
  }
  try {
    config.update({ db: d });
    await initDb(d);
  } catch (e) {
    req.session.setupError = db.humanError(e);
    return res.redirect('/setup');
  }
  // Seviye limitlerini oyunun veritabanından otomatik al
  const lv = settings.detectLevels();
  for (const [k, v] of Object.entries(lv)) await settings.set(k, v);
  req.session.setupRcon = false;
  req.session.setupPanel = false;
  res.redirect('/setup');
}));

router.post('/setup/rcon/test', limiter, guard, mw.wrap(async (req, res) => {
  const host = String(req.body.rcon_host || '').trim();
  const port = parseInt(req.body.rcon_port, 10);
  const password = String(req.body.rcon_password || '');
  if (!host || !port || !password) return res.json({ ok: false, error: 'IP, port ve şifre zorunlu.' });
  res.json(await rconTest({ host, port, password }));
}));

router.post('/setup/rcon', limiter, guard, mw.wrap(async (req, res) => {
  if (!db.isReady()) return res.redirect('/setup');
  if (req.body.skip === '1') {
    await settings.set('rcon_enabled', '0');
    req.session.setupRcon = true;
    return res.redirect('/setup');
  }
  const host = String(req.body.rcon_host || '').trim();
  const port = parseInt(req.body.rcon_port, 10);
  const password = String(req.body.rcon_password || '');
  if (!host || !port || !password) {
    req.session.setupError = 'IP, port ve şifre zorunlu (ya da "Şimdilik atla" deyin).';
    return res.redirect('/setup?step=rcon');
  }
  const t = await rconTest({ host, port, password });
  await settings.setMany({ rcon_host: host, rcon_port: port, rcon_password: password, rcon_enabled: '1' });
  rcon.applySettings();
  if (!t.ok) {
    req.session.setupError = 'Ayarlar kaydedildi ama şu an bağlanılamadı: ' + t.error + ' — Sunucu kapalıysa sorun değil, panel açılınca otomatik bağlanır.';
  }
  req.session.setupRcon = true;
  res.redirect('/setup');
}));

router.post('/setup/panel', limiter, guard, mw.wrap(async (req, res) => {
  if (!db.isReady()) return res.redirect('/setup');
  const b = req.body;
  const lim = (v, d) => { const n = parseInt(v, 10); return Number.isInteger(n) && n >= 0 && n <= 50 ? n : d; };
  await settings.setMany({
    panel_name: String(b.panel_name || 'ArmaPanel').trim().slice(0, 32) || 'ArmaPanel',
    panel_subtitle: String(b.panel_subtitle || 'Admin Panel').trim().slice(0, 32),
    currency: String(b.currency || '₺').trim().slice(0, 6),
    max_cop: lim(b.max_cop, 7),
    max_medic: lim(b.max_medic, 5),
    max_admin: lim(b.max_admin, 5),
    max_donator: lim(b.max_donator, 5),
  });
  await settings.set('base_url', mw.requestBaseUrl(req));
  req.session.setupImport = b.import_legacy === '1';
  req.session.setupPanel = true;
  res.redirect('/setup');
}));

module.exports = router;
