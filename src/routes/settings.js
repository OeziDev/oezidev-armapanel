'use strict';
// Ayarlar: her şey panelden. Gizli değerler (şifreler, anahtarlar) sayfaya asla geri yazılmaz.
const express = require('express');
const crypto = require('crypto');
const config = require('../config');
const db = require('../db');
const settings = require('../settings');
const rcon = require('../rcon/manager');
const { RconManager } = require('../rcon/manager');
const { BattlEyeClient } = require('../rcon/battleye');
const { initDb } = require('../lifecycle');
const audit = require('../audit');
const legacy = require('../legacy');
const players = require('../players');
const mw = require('../middleware');
const pkg = require('../../package.json');

const router = express.Router();
const { requirePerm, requireSuper, wrap } = mw;
const bad = (res, msg, code = 400) => res.status(code).json({ ok: false, error: msg });
const TABS = ['general', 'rcon', 'game', 'modules', 'gamelog', 'backups', 'steam', 'api', 'db', 'system'];

router.get('/settings', requirePerm('settings.manage'), wrap(async (req, res) => {
  const tab = TABS.includes(req.query.tab) ? req.query.tab : 'general';
  const d = config.get().db || {};
  res.render('pages/settings', {
    title: 'Ayarlar', tab, s: settings.publicView(), modules: settings.modules(), MODULES: settings.MODULES,
    dbInfo: { host: d.host, port: d.port, user: d.user, database: d.database },
    detected: settings.detectLevels(), rconStatus: rcon.status(),
    system: {
      node: process.version, version: pkg.version, uptime: Math.round(process.uptime()),
      dbVersion: await db.scalar('SELECT VERSION()').catch(() => '?'),
      tables: ['players', 'vehicles', 'gangs', 'houses', 'containers', 'wanted', 'bans', 'borsa', 'admin'].map((t) => ({ t, ok: db.hasTable(t) })),
      pidCol: db.pidCol(), donatorCol: db.donatorCol(), licenseCols: players.licenseCols().map(([c]) => c),
    },
    legacyInfo: await legacy.available(),
    isSuper: req.staff.is_super,
    watch: require('../watcher').getStatus(), gamelogCats: settings.gamelogCats(), GAMELOG_CATS: settings.GAMELOG_CATS,
    discordError: require('../gamelog').lastDiscordError(),
    backups: tab === 'backups' ? require('../backup').list() : [], sched: require('../scheduler').status,
    historyInfo: tab === 'backups' ? await db.one('SELECT COUNT(*) AS n, COUNT(DISTINCT pid) AS p, MIN(taken_at) AS first, MAX(taken_at) AS last, COALESCE(SUM(LENGTH(data)),0) AS size FROM panel_player_history') : null,
  });
}));

async function done(req, res, what) {
  await audit.log(req, 'settings.update', { details: what });
  res.json({ ok: true, message: 'Ayarlar kaydedildi.' });
}

router.post('/settings/general', requirePerm('settings.manage'), wrap(async (req, res) => {
  let base = settings.get('base_url');
  if (req.staff.is_super && req.body.base_url !== undefined) {
    base = String(req.body.base_url || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+(:\d+)?$/i.test(base)) return bad(res, 'Panel adresi "https://panel.siteadi.com" ya da "http://IP:PORT" biçiminde olmalı (sonunda / olmadan).');
  }
  await settings.setMany({
    panel_name: String(req.body.panel_name || '').trim().slice(0, 32) || 'ArmaPanel',
    panel_subtitle: String(req.body.panel_subtitle || '').trim().slice(0, 32),
    currency: String(req.body.currency || '').trim().slice(0, 6) || '₺',
    base_url: base,
  });
  await done(req, res, 'Genel ayarlar');
}));

// ── RCON ──
async function testRcon(host, port, password) {
  const c = new BattlEyeClient({ host, port, password, timeout: 4000 });
  try {
    await c.connect();
    const list = RconManager.parsePlayers(await c.command('players'));
    return { ok: true, message: `Bağlantı başarılı — sunucuda ${list.length} oyuncu var.` };
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    c.close();
  }
}

// Kayıtlı şifre SADECE kayıtlı sunucuya gönderilir; adres değiştiyse şifre yeniden girilmeli
// (aksi halde biri test adresini kendi IP'si yapıp kayıtlı şifreyi ele geçirebilir).
function rconInput(req) {
  const host = String(req.body.rcon_host || '').trim();
  const port = parseInt(req.body.rcon_port, 10) || 0;
  const same = host === settings.get('rcon_host') && String(port) === String(settings.get('rcon_port'));
  return { host, port, password: req.body.rcon_password ? String(req.body.rcon_password) : (same ? settings.get('rcon_password') : ''), same };
}

router.post('/settings/rcon/test', requirePerm('settings.manage'), wrap(async (req, res) => {
  const r = rconInput(req);
  if (!r.host || !r.port) return bad(res, 'IP ve port gerekli.');
  if (!r.password) return bad(res, r.same ? 'Şifre gerekli.' : 'Adres değiştiği için RCON şifresini yeniden girin.');
  res.json(await testRcon(r.host, r.port, r.password));
}));

router.post('/settings/rcon', requirePerm('settings.manage'), wrap(async (req, res) => {
  const r = rconInput(req);
  const enabled = req.body.rcon_enabled === '1';
  if (enabled && (!r.host || !r.port || !r.password)) return bad(res, r.password || r.same ? 'RCON açıkken IP, port ve şifre zorunlu.' : 'Adres değiştiği için RCON şifresini yeniden girin.');
  if (r.port && (r.port < 1 || r.port > 65535)) return bad(res, 'Port 1-65535 arası olmalı.');
  const poll = Math.min(120, Math.max(5, parseInt(req.body.rcon_poll, 10) || 10));
  await settings.setMany({ rcon_enabled: enabled ? '1' : '0', rcon_host: r.host, rcon_port: r.port || '', rcon_password: r.password, rcon_poll: poll });
  rcon.applySettings();
  await done(req, res, 'RCON ayarları' + (req.body.rcon_password ? ' (şifre değişti)' : ''));
}));

router.post('/settings/rcon/reconnect', requirePerm('settings.manage'), wrap(async (req, res) => {
  rcon.reconnectNow();
  res.json({ ok: true, message: 'Yeniden bağlanılıyor…' });
}));

// ── Oyun ──
router.post('/settings/game', requirePerm('settings.manage'), wrap(async (req, res) => {
  const lim = (v) => { const n = parseInt(v, 10); return Number.isInteger(n) && n >= 0 && n <= 50 ? n : null; };
  const vals = { max_cop: lim(req.body.max_cop), max_medic: lim(req.body.max_medic), max_admin: lim(req.body.max_admin), max_donator: lim(req.body.max_donator) };
  if (Object.values(vals).some((v) => v === null)) return bad(res, 'Seviye limitleri 0-50 arası sayı olmalı.');
  const mode = ['queue', 'block', 'off'].includes(req.body.online_mode) ? req.body.online_mode : 'queue';
  const wait = Math.min(30, Math.max(0, parseInt(req.body.offline_wait, 10) || 0));
  await settings.setMany(Object.assign(vals, { online_mode: mode, offline_wait: wait }));
  players.invalidateUnion();
  await done(req, res, 'Oyun ayarları');
}));

// ── Modüller ──
router.post('/settings/modules', requirePerm('settings.manage'), wrap(async (req, res) => {
  let on = req.body.modules;
  if (!Array.isArray(on)) on = on ? [on] : [];
  const out = {};
  for (const k of Object.keys(settings.MODULES)) out[k] = on.includes(k);
  await settings.set('modules', JSON.stringify(out));
  await done(req, res, 'Modüller: ' + Object.entries(out).filter(([, v]) => v).map(([k]) => k).join(', '));
}));

// ── Steam ──
router.post('/settings/steam', requirePerm('settings.manage'), wrap(async (req, res) => {
  if (req.body.clear === '1') await settings.set('steam_api_key', '');
  else if (req.body.steam_api_key) {
    const k = String(req.body.steam_api_key).trim();
    if (!/^[0-9A-F]{32}$/i.test(k)) return bad(res, 'Steam Web API anahtarı 32 karakterlik bir kod olmalı.');
    await settings.set('steam_api_key', k);
  }
  await done(req, res, 'Steam ayarları');
}));

// ── API ──
router.post('/settings/api', requirePerm('settings.manage'), wrap(async (req, res) => {
  await settings.set('api_enabled', req.body.api_enabled === '1' ? '1' : '0');
  await done(req, res, 'API ' + (req.body.api_enabled === '1' ? 'açıldı' : 'kapatıldı'));
}));

router.post('/settings/api/regenerate', requirePerm('settings.manage'), wrap(async (req, res) => {
  await settings.set('api_key', crypto.randomBytes(24).toString('hex'));
  await audit.log(req, 'settings.update', { details: 'API anahtarı yenilendi' });
  res.json({ ok: true, message: 'Yeni API anahtarı oluşturuldu.', reload: true });
}));

// ── Veritabanı (sadece süper admin) ──
function dbInput(req) {
  const cur = config.get().db || {};
  const d = {
    host: String(req.body.host || '').trim(),
    port: parseInt(req.body.port, 10) || 3306,
    user: String(req.body.user || '').trim(),
    database: String(req.body.database || '').trim(),
  };
  const same = d.host === cur.host && String(d.port) === String(cur.port) && d.user === cur.user;
  d.password = req.body.password ? String(req.body.password) : (same ? cur.password : '');
  d.needsPassword = !req.body.password && !same;
  return d;
}

router.post('/settings/db/test', requirePerm('settings.manage'), requireSuper, wrap(async (req, res) => {
  const d = dbInput(req);
  if (d.needsPassword) return bad(res, 'Sunucu / kullanıcı değiştiği için şifreyi yeniden girin.');
  delete d.needsPassword;
  const r = await db.test(d);
  if (!r.ok) return res.json(r);
  const altis = ['players', 'vehicles'].every((t) => r.tables.includes(t));
  res.json({ ok: true, message: `Bağlantı başarılı (MySQL ${r.version}, ${r.tables.length} tablo). ${altis ? 'Altis Life tabloları bulundu.' : 'DİKKAT: players/vehicles tabloları yok — bu bir Altis Life veritabanı olmayabilir.'}` });
}));

router.post('/settings/db', requirePerm('settings.manage'), requireSuper, wrap(async (req, res) => {
  const d = dbInput(req);
  if (d.needsPassword) return bad(res, 'Sunucu / kullanıcı değiştiği için şifreyi yeniden girin.');
  delete d.needsPassword;
  const r = await db.test(d);
  if (!r.ok) return bad(res, r.error);
  const old = config.get().db;
  try {
    await initDb(d);
    // Yeni veritabanında bu yönetici yoksa kendini kilitlememesi için ekle.
    await db.query(
      "INSERT INTO panel_staff (steamid, name, avatar, is_super, perms, created_by, note) VALUES (?,?,?,1,'[]','db-değişikliği','Veritabanı değişince eklendi') ON DUPLICATE KEY UPDATE is_super=1, active=1",
      [req.staff.steamid, req.staff.name, req.staff.avatar || '']
    );
    const me = await db.one('SELECT id FROM panel_staff WHERE steamid=?', [req.staff.steamid]);
    req.session.staffId = me.id;
    req.session.staffSteam = req.staff.steamid;
    config.update({ db: d });
  } catch (e) {
    await initDb(old).catch(() => {});
    return bad(res, 'Yeni veritabanına geçilemedi: ' + db.humanError(e));
  }
  await audit.log(req, 'settings.update', { details: `Veritabanı değişti: ${d.user}@${d.host}:${d.port}/${d.database}` });
  res.json({ ok: true, message: 'Veritabanı bağlantısı güncellendi.', reload: true });
}));

router.post('/settings/legacy-import', requirePerm('settings.manage'), requireSuper, wrap(async (req, res) => {
  const info = await legacy.available();
  if (!info) return bad(res, 'Aktarılacak eski panel verisi yok ya da daha önce aktarıldı.');
  const r = await legacy.run(req.staff.name);
  await audit.log(req, 'legacy.import', { details: `Eski panelden aktarıldı: ${r.staff} personel, ${r.logs} log, ${r.notes} not, ${r.reimbursements} tazminat, ${r.protected} koruma kaydı` });
  res.json({ ok: true, reload: true, message: `Aktarıldı: ${r.staff} personel, ${r.logs} log, ${r.notes} not, ${r.reimbursements} tazminat, ${r.protected} koruma kaydı.` });
}));

module.exports = router;
