'use strict';
const express = require('express');
const db = require('../db');
const settings = require('../settings');
const mw = require('../middleware');

const router = express.Router();

let statsCache = { t: 0, data: null };
async function stats() {
  if (statsCache.data && Date.now() - statsCache.t < 30000) return statsCache.data;
  const s = {};
  const c = async (key, table, where = '') => {
    if (!db.hasTable(table)) return;
    s[key] = Number(await db.scalar(`SELECT COUNT(*) FROM ${db.id(table)} ${where}`)) || 0;
  };
  await c('players', 'players');
  await c('vehicles', 'vehicles', db.hasCol('vehicles', 'alive') ? 'WHERE alive=1' : '');
  await c('gangs', 'gangs', db.hasCol('gangs', 'active') ? 'WHERE active=1' : '');
  await c('houses', 'houses', db.hasCol('houses', 'owned') ? 'WHERE owned=1' : '');
  await c('wanted', 'wanted', db.hasCol('wanted', 'active') ? 'WHERE active=1' : '');
  await c('bans', 'bans');
  if (db.hasTable('players') && db.hasCol('players', 'cash') && db.hasCol('players', 'bankacc')) {
    s.money = Number(await db.scalar('SELECT COALESCE(SUM(cash),0) + COALESCE(SUM(bankacc),0) FROM players')) || 0;
  }
  if (db.hasTable('players') && db.hasCol('players', 'last_seen')) {
    s.active24 = Number(await db.scalar('SELECT COUNT(*) FROM players WHERE last_seen >= NOW() - INTERVAL 1 DAY')) || 0;
    s.new7 = db.hasCol('players', 'insert_time') ? Number(await db.scalar('SELECT COUNT(*) FROM players WHERE insert_time >= NOW() - INTERVAL 7 DAY')) || 0 : null;
  }
  statsCache = { t: Date.now(), data: s };
  return s;
}

router.get('/', mw.wrap(async (req, res) => {
  const s = await stats();
  let recent = [];
  if (db.hasTable('players') && mw.can(req.staff, 'players.view')) {
    const order = db.hasCol('players', 'last_seen') ? 'last_seen' : db.pidCol();
    recent = (await db.query(`SELECT * FROM players ORDER BY ${db.id(order)} DESC LIMIT 8`)).map((r) => ({
      name: r.name, pid: String(r[db.pidCol()]), last_seen: r.last_seen || '', coplevel: r.coplevel, mediclevel: r.mediclevel, adminlevel: r.adminlevel,
    }));
  }
  let logs = [];
  if (mw.can(req.staff, 'logs.view')) logs = await db.query('SELECT * FROM panel_logs ORDER BY id DESC LIMIT 8');
  let alarms = [];
  if (settings.moduleOn('gamelog')) {
    const cats = require('../gamelog').allowedCats((p) => mw.can(req.staff, p));
    if (cats.length) alarms = await db.query(`SELECT *, TIMESTAMPDIFF(SECOND, created_at, NOW()) AS age FROM panel_gamelog WHERE flag = 1 AND created_at > NOW() - INTERVAL 1 DAY AND cat IN (${cats.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 6`, cats);
  }
  res.render('pages/dashboard', { title: 'Dashboard', s, recent, logs, alarms, rconConfigured: settings.rconConfigured() });
}));

module.exports = router;
