'use strict';
// Dış API (Discord botu, web sitesi vb. için). Sadece okuma yapar.
// Kullanım: GET /api/v1/status  —  başlık: Authorization: Bearer <API_ANAHTARI>
const express = require('express');
const crypto = require('crypto');
const config = require('../config');
const db = require('../db');
const settings = require('../settings');
const rcon = require('../rcon/manager');
const steam = require('../steam');
const arma = require('../arma');
const mw = require('../middleware');

const router = express.Router();
const limiter = mw.rateLimit({ windowMs: 60 * 1000, max: 120, message: 'Çok fazla istek.' });

router.use(limiter, (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!config.get().installed || !db.isReady()) return res.status(503).json({ ok: false, error: 'Panel hazır değil.' });
  if (!settings.bool('api_enabled')) return res.status(403).json({ ok: false, error: 'API kapalı.' });
  const auth = String(req.get('authorization') || '');
  const key = auth.startsWith('Bearer ') ? auth.slice(7).trim() : String(req.query.key || '');
  const real = String(settings.get('api_key') || '');
  const a = Buffer.from(key);
  const b = Buffer.from(real);
  if (!real || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ ok: false, error: 'Geçersiz API anahtarı.' });
  next();
});

const wrap = mw.wrap;
const pidc = () => db.id(db.pidCol());

router.get('/status', wrap(async (req, res) => {
  const st = rcon.status();
  res.json({
    ok: true,
    server: { state: st.state, online: st.state === 'connected', players: st.count },
    players: rcon.players.map((p) => ({ name: p.name, steamid: p.pid || null, ping: p.ping })),
  });
}));

router.get('/stats', wrap(async (req, res) => {
  const out = {};
  if (db.hasTable('players')) {
    out.players = Number(await db.scalar('SELECT COUNT(*) FROM players'));
    out.money = Number(await db.scalar('SELECT COALESCE(SUM(cash),0)+COALESCE(SUM(bankacc),0) FROM players'));
  }
  if (db.hasTable('vehicles')) out.vehicles = Number(await db.scalar('SELECT COUNT(*) FROM vehicles'));
  if (db.hasTable('gangs')) out.gangs = Number(await db.scalar('SELECT COUNT(*) FROM gangs WHERE active=1'));
  if (db.hasTable('houses')) out.houses = Number(await db.scalar('SELECT COUNT(*) FROM houses WHERE owned=1'));
  res.json({ ok: true, stats: out });
}));

router.get('/player/:steamid', wrap(async (req, res) => {
  if (!steam.isSteamId(req.params.steamid) || !db.hasTable('players')) return res.status(400).json({ ok: false, error: 'Geçersiz Steam ID.' });
  const p = await db.one(`SELECT * FROM players WHERE ${pidc()}=?`, [req.params.steamid]);
  if (!p) return res.status(404).json({ ok: false, error: 'Oyuncu bulunamadı.' });
  const donCol = db.donatorCol();
  res.json({
    ok: true,
    player: {
      steamid: req.params.steamid, name: p.name, cash: p.cash, bank: p.bankacc,
      coplevel: Number(p.coplevel), mediclevel: Number(p.mediclevel), adminlevel: Number(p.adminlevel),
      donator: donCol ? Number(p[donCol]) : null, blacklist: !!p.blacklist, arrested: !!p.arrested,
      last_seen: p.last_seen || null, online: rcon.playerStatus(req.params.steamid) === 'online',
      licenses: arma.parseLicenses(p.civ_licenses).filter((l) => l.value).map((l) => l.key),
    },
  });
}));

router.get('/richlist', wrap(async (req, res) => {
  if (!db.hasTable('players')) return res.json({ ok: true, players: [] });
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
  const rows = await db.query(`SELECT name, ${pidc()} AS pid, cash, bankacc FROM players ORDER BY (cash + bankacc) DESC LIMIT ?`, [limit]);
  res.json({ ok: true, players: rows.map((r) => ({ name: r.name, steamid: String(r.pid), cash: r.cash, bank: r.bankacc, total: Number(r.cash) + Number(r.bankacc) })) });
}));

router.get('/wanted', wrap(async (req, res) => {
  if (!db.hasTable('wanted')) return res.json({ ok: true, wanted: [] });
  const rows = await db.query(`SELECT * FROM wanted ${db.hasCol('wanted', 'active') ? 'WHERE active=1' : ''} ORDER BY wantedBounty DESC LIMIT 200`);
  res.json({ ok: true, wanted: rows.map((r) => ({ steamid: r.wantedID, name: r.wantedName, bounty: r.wantedBounty, crimes: arma.stringList(r.wantedCrimes) })) });
}));

router.get('/gangs', wrap(async (req, res) => {
  if (!db.hasTable('gangs')) return res.json({ ok: true, gangs: [] });
  const rows = await db.query('SELECT * FROM gangs WHERE active=1 ORDER BY bank DESC LIMIT 200');
  res.json({ ok: true, gangs: rows.map((g) => ({ id: g.id, name: g.name, owner: g.owner, members: arma.stringList(g.members).length, maxmembers: g.maxmembers, bank: g.bank })) });
}));

router.get('/staff-roles', wrap(async (req, res) => {
  // Oyun içi rollerin sayısı (Discord rol senkronu vb. için)
  if (!db.hasTable('players')) return res.json({ ok: true });
  const cnt = async (col) => (db.hasCol('players', col) ? Number(await db.scalar(`SELECT COUNT(*) FROM players WHERE ${db.id(col)} <> '0'`)) : null);
  res.json({ ok: true, cops: await cnt('coplevel'), medics: await cnt('mediclevel'), admins: await cnt('adminlevel') });
}));

router.use((req, res) => res.status(404).json({ ok: false, error: 'Bilinmeyen API ucu.' }));
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => res.status(500).json({ ok: false, error: 'Sunucu hatası.' }));

module.exports = router;
