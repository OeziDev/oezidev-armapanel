'use strict';
// Oyun logu, ekonomi sayfası ve oyun logu ayarları.
const express = require('express');
const db = require('../db');
const settings = require('../settings');
const gamelog = require('../gamelog');
const watcher = require('../watcher');
const audit = require('../audit');
const mw = require('../middleware');

const router = express.Router();
const { requirePerm, wrap, can } = mw;
const bad = (res, msg, code = 400) => res.status(code).json({ ok: false, error: msg });
const ANY = ['gamelog.view', 'gamelog.money', 'gamelog.chat'];

function parseData(s) {
  if (!s) return {};
  try { const v = JSON.parse(s); return v && typeof v === 'object' ? v : {}; } catch (_) { return {}; }
}

// Filtreleri SQL'e çevirir (sadece yetkili kategoriler)
function buildFilter(req) {
  const allowed = gamelog.allowedCats((p) => can(req.staff, p));
  const f = {
    cat: String(req.query.cat || ''),
    q: String(req.query.q || '').trim().slice(0, 64),
    text: String(req.query.text || '').trim().slice(0, 100),
    from: /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : '',
    to: /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : '',
    min: Math.max(0, parseInt(String(req.query.min || '').replace(/[. ]/g, ''), 10) || 0),
  };
  if (f.cat !== 'alarm' && !allowed.includes(f.cat)) f.cat = '';
  const where = [];
  const params = [];
  if (!allowed.length) where.push('1 = 0');
  else { where.push(`cat IN (${allowed.map(() => '?').join(',')})`); params.push(...allowed); }
  if (f.cat === 'alarm') where.push('flag = 1');
  else if (f.cat) { where.push('cat = ?'); params.push(f.cat); }
  if (/^\d{17}$/.test(f.q)) { where.push('(pid = ? OR tpid = ?)'); params.push(f.q, f.q); }
  else if (f.q) { where.push('(name LIKE ? OR tname LIKE ?)'); params.push('%' + f.q + '%', '%' + f.q + '%'); }
  if (f.text) { where.push('text LIKE ?'); params.push('%' + f.text + '%'); }
  if (f.from) { where.push('created_at >= ?'); params.push(f.from + ' 00:00:00'); }
  if (f.to) { where.push('created_at < DATE_ADD(?, INTERVAL 1 DAY)'); params.push(f.to + ' 00:00:00'); }
  if (f.min) { where.push('amount IS NOT NULL AND ABS(amount) >= ?'); params.push(f.min); }
  return { f, allowed, sql: 'WHERE ' + where.join(' AND '), params };
}

function decorate(rows, req) {
  const showIp = can(req.staff, 'gamelog.ip');
  return rows.map((r) => {
    const d = parseData(r.data);
    return { ...r, reason: d._r || '', ip: showIp && d.ip ? d.ip : '', srv: !!d.srv, admin: !!d.admin };
  });
}

// ══ OYUN LOGU ══
router.get('/gamelog', requirePerm(...ANY), wrap(async (req, res) => {
  const { f, allowed, sql, params } = buildFilter(req);
  const perPage = 60;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const rows = await db.query(`SELECT *, TIMESTAMPDIFF(SECOND, created_at, NOW()) AS age FROM panel_gamelog ${sql} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, perPage + 1, (page - 1) * perPage]);
  const hasNext = rows.length > perPage;
  res.render('pages/gamelog', {
    title: 'Oyun Logu', rows: decorate(rows.slice(0, perPage), req), f, allowed, page, hasNext,
    CATS: gamelog.CATS, CAT_STYLE: gamelog.CAT_STYLE, status: watcher.getStatus(), cats: settings.gamelogCats(),
    alarmCount: gamelog.getAlarmCount(),
  });
}));

router.get('/gamelog.csv', requirePerm('gamelog.export'), wrap(async (req, res) => {
  const { sql, params } = buildFilter(req);
  const rows = await db.query(`SELECT * FROM panel_gamelog ${sql} ORDER BY id DESC LIMIT 50000`, params);
  const cell = (v) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // Excel formül enjeksiyonuna karşı
    return '"' + s.replace(/"/g, '""') + '"';
  };
  const head = ['Tarih', 'Kategori', 'İşlem', 'Oyuncu', 'Steam64', 'Karşı taraf', 'Karşı Steam64', 'Tutar', 'Olay', 'Panelden', 'Alarm'];
  const lines = [head.map(cell).join(';')];
  for (const r of decorate(rows, req)) {
    lines.push([r.created_at, gamelog.CATS[r.cat] || r.cat, r.action, r.name, r.pid, r.tname, r.tpid, r.amount, r.text, r.by_panel, r.flag ? (r.reason || 'evet') : ''].map(cell).join(';'));
  }
  await audit.log(req, 'gamelog.export', { details: `${rows.length} satır CSV` });
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="oyun-logu-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send('﻿' + lines.join('\r\n'));
}));

router.post('/gamelog/scan', requirePerm('settings.manage'), wrap(async (req, res) => {
  const r = await watcher.scan();
  if (!r.ok) return bad(res, r.error);
  const base = r.baselined && r.baselined.length ? ` İlk tarama yapıldı (${r.baselined.join(', ')}): bundan sonraki değişiklikler loglanacak.` : '';
  res.json({ ok: true, message: `Tarama bitti: ${r.events} yeni kayıt, ${r.ms} ms.${base}`, reload: r.events > 0 });
}));

// ══ EKONOMİ ══
function downsample(list, max) {
  if (list.length <= max) return list;
  const step = list.length / max;
  const out = [];
  for (let i = 0; i < max; i++) out.push(list[Math.floor(i * step)]);
  out.push(list[list.length - 1]);
  return out;
}

router.get('/economy', requirePerm('gamelog.money'), wrap(async (req, res) => {
  const days = [1, 7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
  const hasMoney = db.hasTable('players') && db.hasCol('players', 'cash') && db.hasCol('players', 'bankacc');
  const now = hasMoney ? await db.one('SELECT COALESCE(SUM(cash),0) AS cash, COALESCE(SUM(bankacc),0) AS bank, COUNT(*) AS n FROM players') : null;
  let gangBank = 0;
  if (db.hasTable('gangs') && db.hasCol('gangs', 'bank')) gangBank = Number(await db.scalar(`SELECT COALESCE(SUM(bank),0) FROM gangs ${db.hasCol('gangs', 'active') ? 'WHERE active = 1' : ''}`)) || 0;
  const series = downsample(await db.query('SELECT at, cash, bank, gang_bank, players, online FROM panel_economy WHERE at >= NOW() - INTERVAL ? DAY ORDER BY at', [days]), 240)
    .map((r) => ({ at: r.at, total: Number(r.cash) + Number(r.bank), cash: Number(r.cash), bank: Number(r.bank), online: r.online }));
  const dayAgo = await db.one('SELECT cash, bank FROM panel_economy WHERE at <= NOW() - INTERVAL 1 DAY ORDER BY at DESC LIMIT 1');
  const total = now ? Number(now.cash) + Number(now.bank) : 0;
  const change24 = dayAgo ? total - (Number(dayAgo.cash) + Number(dayAgo.bank)) : null;

  const since = 'created_at > NOW() - INTERVAL 1 DAY';
  const gainers = await db.query(`SELECT pid, MAX(name) AS name, SUM(amount) AS s FROM panel_gamelog WHERE cat='para' AND action IN ('money','atm') AND ${since} AND pid <> '' GROUP BY pid HAVING s > 0 ORDER BY s DESC LIMIT 10`);
  const losers = await db.query(`SELECT pid, MAX(name) AS name, SUM(amount) AS s FROM panel_gamelog WHERE cat='para' AND action IN ('money','atm') AND ${since} AND pid <> '' GROUP BY pid HAVING s < 0 ORDER BY s ASC LIMIT 10`);
  const jumps = await db.query(`SELECT * FROM panel_gamelog WHERE cat='para' AND action='money' AND amount > 0 AND ${since} ORDER BY amount DESC LIMIT 10`);
  const transfers = await db.query("SELECT * FROM panel_gamelog WHERE cat='para' AND action='transfer' AND created_at > NOW() - INTERVAL 7 DAY ORDER BY amount DESC LIMIT 15");
  const rich = hasMoney ? await db.query(`SELECT ${db.id(db.pidCol())} AS pid, name, cash, bankacc, (cash + bankacc) AS total FROM players ORDER BY total DESC LIMIT 10`) : [];
  const flowRep = await require('../flow').server(days);
  res.render('pages/economy', {
    title: 'Ekonomi', days, now, total, gangBank, change24, series, gainers, losers, jumps: decorate(jumps, req), transfers: decorate(transfers, req), rich, flowRep,
  });
}));

// ══ AYARLAR ══
router.post('/settings/gamelog', requirePerm('settings.manage'), wrap(async (req, res) => {
  const num = (v, min, max, def) => { const n = parseInt(String(v || '').replace(/[. ]/g, ''), 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
  let cats = req.body.cats;
  if (!Array.isArray(cats)) cats = cats ? [cats] : [];
  const catObj = {};
  for (const k of Object.keys(settings.GAMELOG_CATS)) catObj[k] = cats.includes(k);
  const mods = settings.modules();
  mods.gamelog = req.body.enabled === '1';
  const vals = {
    modules: JSON.stringify(mods),
    gamelog_interval: num(req.body.interval, 10, 600, 30),
    gamelog_days: num(req.body.days, 1, 3650, 60),
    gamelog_alarm_money: num(req.body.alarm_money, 0, 1e15, 1000000),
    gamelog_transfer_min: num(req.body.transfer_min, 1, 1e15, 10000),
    gamelog_cats: JSON.stringify(catObj),
    discord_alarms: req.body.discord_alarms === '1' ? '1' : '0',
    gamelog_multi_ip: req.body.multi_ip === '1' ? '1' : '0',
    gamelog_ip_whitelist: String(req.body.ip_whitelist || '').split(/[\s,;]+/).map((x) => x.trim()).filter((x) => /^(\d{1,3}\.){3}\d{1,3}$/.test(x) || (x.includes(':') && /^[0-9a-f:]{2,45}$/i.test(x))).slice(0, 200).join(', '),
    device_alarm: req.body.device_alarm === '1' ? '1' : '0',
    device_ban_action: ['alarm', 'kick', 'ban'].includes(req.body.device_ban_action) ? req.body.device_ban_action : 'alarm',
  };
  const hook = String(req.body.discord_webhook || '').trim();
  if (req.body.clear_webhook === '1') vals.discord_webhook = '';
  else if (hook) {
    if (!gamelog.WEBHOOK_RE.test(hook)) return bad(res, 'Discord webhook adresi "https://discord.com/api/webhooks/…" ile başlamalı.');
    vals.discord_webhook = hook;
  }
  await settings.setMany(vals);
  watcher.schedule();
  await audit.log(req, 'settings.update', { details: `Oyun logu: ${mods.gamelog ? 'açık' : 'kapalı'}, ${vals.gamelog_interval} sn, ${vals.gamelog_days} gün` });
  res.json({ ok: true, message: 'Oyun logu ayarları kaydedildi.', reload: true });
}));

router.post('/settings/gamelog/discord-test', requirePerm('settings.manage'), wrap(async (req, res) => {
  const hook = String(req.body.discord_webhook || '').trim() || settings.get('discord_webhook');
  if (!hook) return bad(res, 'Önce webhook adresini girin.');
  const r = await gamelog.post(hook, `✅ ${settings.get('panel_name')} paneli bağlandı — oyun logu alarmları bu kanala gelecek.`);
  if (!r.ok) return bad(res, r.error);
  res.json({ ok: true, message: 'Discord kanalına test mesajı gönderildi.' });
}));

module.exports = router;
