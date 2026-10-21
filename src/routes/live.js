'use strict';
// Sunucu (RCON) sayfaları ve canlı JSON uçları: online oyuncular, mesaj, kick, ban, konsol.
const express = require('express');
const db = require('../db');
const settings = require('../settings');
const rcon = require('../rcon/manager');
const steam = require('../steam');
const audit = require('../audit');
const mw = require('../middleware');

const router = express.Router();
const { requirePerm, wrap, can } = mw;

async function protectedGuids() {
  const rows = await db.query('SELECT guid, name FROM panel_protected');
  return new Map(rows.map((r) => [r.guid, r.name]));
}

async function assertNotProtected(guid) {
  if (!guid) return;
  const row = await db.one('SELECT name FROM panel_protected WHERE guid=?', [guid]);
  if (row) throw mw.userError(`Bu oyuncu koruma listesinde (${row.name || guid}). Önce listeden çıkarın.`, 409);
}

// Slot numarası değişmiş olabilir: işlemi yapmadan önce slot hâlâ aynı GUID'e mi ait kontrol et.
async function resolveSlot(slot, guid) {
  if (!rcon.isConnected()) throw mw.userError('Sunucuya (RCON) bağlı değil.', 503);
  await rcon.refreshPlayers();
  const p = rcon.players.find((x) => x.slot === parseInt(slot, 10));
  if (!p) throw mw.userError('Oyuncu artık sunucuda değil.', 409);
  if (guid && p.guid && p.guid !== String(guid).toLowerCase()) throw mw.userError('Oyuncu listesi değişti, sayfayı yenileyip tekrar deneyin.', 409);
  return p;
}

const ok = (res, extra = {}) => res.json(Object.assign({ ok: true }, extra));

// ── Sayfalar ──
router.get('/server', requirePerm('rcon.view'), wrap(async (req, res) => {
  res.render('pages/server', { title: 'Sunucu', configured: settings.rconConfigured() });
}));

router.get('/console', requirePerm('rcon.console'), (req, res) => {
  if (!settings.moduleOn('console')) return res.redirect('/server');
  res.render('pages/console', { title: 'Canlı Konsol' });
});

// ── Canlı durum ──
router.get('/live/status', wrap(async (req, res) => {
  const st = rcon.status();
  if (!can(req.staff, 'rcon.view')) return res.json({ ok: true, status: { state: st.state, count: st.count, configured: st.configured } });
  const prot = await protectedGuids();
  const showIp = can(req.staff, 'rcon.ban');
  const players = rcon.players.map((p) => ({
    slot: p.slot, name: p.name, ping: p.ping, guid: p.guid, verified: p.verified, lobby: p.lobby,
    pid: p.pid, dbName: p.dbName, ip: showIp ? p.ip : undefined, protected: prot.has(p.guid),
  }));
  res.json({ ok: true, status: st, players, updated: rcon.playersAt });
}));

router.post('/live/refresh', requirePerm('rcon.view'), wrap(async (req, res) => {
  await rcon.refreshPlayers();
  ok(res);
}));

router.post('/live/reconnect', requirePerm('settings.manage'), wrap(async (req, res) => {
  rcon.reconnectNow();
  ok(res, { message: 'Yeniden bağlanılıyor…' });
}));

router.post('/live/say', requirePerm('rcon.message'), wrap(async (req, res) => {
  const message = rcon.sanitize(req.body.message);
  if (!message) return res.status(400).json({ ok: false, error: 'Mesaj boş olamaz.' });
  let target = -1;
  let targetName = 'Herkes';
  if (req.body.slot !== undefined && req.body.slot !== '' && req.body.slot !== '-1') {
    const p = await resolveSlot(req.body.slot, req.body.guid);
    target = p.slot;
    targetName = p.name;
  }
  await rcon.say(target, message);
  rcon.logPanel(`[${req.staff.name}] ${target === -1 ? 'Global' : targetName}: ${message}`);
  await audit.log(req, 'rcon.say', { targetName, details: message });
  ok(res, { message: 'Mesaj gönderildi.' });
}));

router.post('/live/kick', requirePerm('rcon.kick'), wrap(async (req, res) => {
  const p = await resolveSlot(req.body.slot, req.body.guid);
  if (!p.guid) throw mw.userError('Oyuncunun GUID\'i henüz doğrulanmadı, birkaç saniye sonra tekrar deneyin.', 409);
  await assertNotProtected(p.guid);
  const reason = rcon.sanitize(req.body.reason, 120) || 'Admin Kick';
  await rcon.kick(p.slot, reason);
  rcon.logPanel(`[${req.staff.name}] ${p.name} kick: ${reason}`);
  await audit.log(req, 'rcon.kick', { target: p.pid || p.guid, targetName: p.name, details: reason });
  ok(res, { message: p.name + ' sunucudan atıldı.' });
}));

// Ban: oyuncu online ise slot ile (anında atılır), değilse GUID/Steam ID ile ban listesine eklenir.
router.post('/live/ban', requirePerm('rcon.ban'), wrap(async (req, res) => {
  const minutes = Math.max(0, parseInt(req.body.minutes, 10) || 0);
  const reason = rcon.sanitize(req.body.reason, 120);
  if (!reason) return res.status(400).json({ ok: false, error: 'Ban sebebi zorunlu.' });
  const dur = minutes === 0 ? 'kalıcı' : minutes + ' dk';

  if (req.body.slot !== undefined && req.body.slot !== '') {
    const p = await resolveSlot(req.body.slot, req.body.guid);
    if (!p.guid) throw mw.userError('Oyuncunun GUID\'i henüz doğrulanmadı, birkaç saniye sonra tekrar deneyin.', 409);
    await assertNotProtected(p.guid);
    await rcon.banOnline(p.slot, minutes, reason);
    rcon.logPanel(`[${req.staff.name}] ${p.name} banlandı (${dur}): ${reason}`);
    await audit.log(req, 'rcon.ban', { target: p.pid || p.guid, targetName: p.name, details: `${dur} — ${reason}` });
    return ok(res, { message: p.name + ' banlandı (' + dur + ').' });
  }

  let guid = String(req.body.guid || '').trim().toLowerCase();
  const steamid = String(req.body.steamid || '').trim();
  if (!guid && steam.isSteamId(steamid)) guid = steam.guid(steamid);
  if (!/^[0-9a-f]{32}$/.test(guid)) return res.status(400).json({ ok: false, error: 'Geçerli bir Steam64 ID ya da BattlEye GUID girin.' });
  await assertNotProtected(guid);
  const online = rcon.players.find((x) => x.guid === guid);
  if (online) {
    await rcon.banOnline(online.slot, minutes, reason);
  } else {
    await rcon.addBan(guid, minutes, reason);
  }
  const name = String(req.body.name || (online && online.name) || '').slice(0, 64);
  rcon.logPanel(`[${req.staff.name}] ${name || guid} banlandı (${dur}): ${reason}`);
  await audit.log(req, 'rcon.ban', { target: steamid || guid, targetName: name, details: `${dur} — ${reason}` });
  ok(res, { message: 'Ban eklendi (' + dur + ').' });
}));

router.get('/live/bans', requirePerm('rcon.ban'), wrap(async (req, res) => {
  const list = await rcon.bans();
  const guidMap = rcon.guidMap;
  ok(res, {
    bans: list.map((b) => {
      const hit = b.type === 'guid' ? guidMap.get(b.value.toLowerCase()) : null;
      return Object.assign(b, { pid: hit ? hit.pid : '', name: hit ? hit.name : '' });
    }),
  });
}));

router.post('/live/unban', requirePerm('rcon.ban'), wrap(async (req, res) => {
  const id = parseInt(req.body.id, 10);
  const value = String(req.body.value || '').toLowerCase();
  // Ban numaraları kayabilir: kaldırmadan önce numaranın hâlâ aynı kayda ait olduğunu doğrula.
  const list = await rcon.bans();
  const hit = list.find((b) => b.id === id);
  if (!hit || (value && hit.value.toLowerCase() !== value)) return res.status(409).json({ ok: false, error: 'Ban listesi değişti, yenileyip tekrar deneyin.' });
  await rcon.removeBan(id);
  rcon.logPanel(`[${req.staff.name}] ban kaldırıldı: ${hit.value}`);
  const g = rcon.guidMap.get(hit.value.toLowerCase());
  await audit.log(req, 'rcon.unban', { target: g ? g.pid : hit.value, targetName: g ? g.name : '', details: hit.reason });
  ok(res, { message: 'Ban kaldırıldı.' });
}));

const SERVER_ACTIONS = {
  lock: { perm: 'rcon.lock', cmd: '#lock', label: 'Sunucu kilitlendi' },
  unlock: { perm: 'rcon.lock', cmd: '#unlock', label: 'Sunucu kilidi açıldı' },
  restart: { perm: 'rcon.restart', cmd: '#restart', label: 'Görev yeniden başlatıldı' },
  restartserver: { perm: 'rcon.restart', cmd: '#restartserver', label: 'Sunucu yeniden başlatıldı' },
  shutdown: { perm: 'rcon.shutdown', cmd: '#shutdown', label: 'Sunucu kapatıldı' },
};

router.post('/live/server', wrap(async (req, res) => {
  const a = SERVER_ACTIONS[req.body.action];
  if (!a) return res.status(400).json({ ok: false, error: 'Geçersiz işlem.' });
  if (!can(req.staff, a.perm)) return res.status(403).json({ ok: false, error: 'Bu işlem için yetkiniz yok.' });
  await rcon.command(a.cmd);
  rcon.logPanel(`[${req.staff.name}] ${a.label} (${a.cmd})`);
  await audit.log(req, 'rcon.server', { details: `${a.label} (${a.cmd})` });
  ok(res, { message: a.label + '.' });
}));

// ── Konsol ──
router.get('/live/console', requirePerm('rcon.console'), (req, res) => {
  ok(res, { lines: rcon.consoleAfter(req.query.after), state: rcon.status().state });
});

router.post('/live/command', requirePerm('rcon.command'), wrap(async (req, res) => {
  const cmd = String(req.body.cmd || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 300);
  if (!cmd) return res.status(400).json({ ok: false, error: 'Komut boş.' });
  // Konsoldan yazılan komut, paneldeki karşılığının yetkisini atlayamaz.
  const RULES = [
    [/^#shutdown\b/i, 'rcon.shutdown'],
    [/^#(restart|restartserver|mission|missions|reassign)\b/i, 'rcon.restart'],
    [/^#(lock|unlock)\b/i, 'rcon.lock'],
    [/^kick\b/i, 'rcon.kick'],
    [/^(ban|addban|removeban|loadbans|writebans)\b/i, 'rcon.ban'],
    [/^say\b/i, 'rcon.message'],
    [/^(rconpassword|maxping|loadscripts|loadevents|#exec|#init|#monitor|#debug|#login|#logout|#beserver|#kick)\b/i, 'SUPER'],
  ];
  for (const [re, perm] of RULES) {
    if (!re.test(cmd)) continue;
    if (perm === 'SUPER' ? !req.staff.is_super : !can(req.staff, perm)) return res.status(403).json({ ok: false, error: 'Bu komut için yetkiniz yok.' });
  }
  if (/^#/.test(cmd) && !RULES.some(([re]) => re.test(cmd)) && !req.staff.is_super) return res.status(403).json({ ok: false, error: 'Bu # komutu sadece süper admine açık.' });
  // Konsoldan kick/ban de koruma listesine takılır
  const km = /^(kick|ban)\s+(\d+)\b/i.exec(cmd);
  if (km) {
    const target = await resolveSlot(km[2], '');
    if (!target.guid) throw mw.userError('Oyuncunun GUID\'i henüz doğrulanmadı, birkaç saniye sonra tekrar deneyin.', 409);
    await assertNotProtected(target.guid);
  }
  const ab = /^addban\s+([0-9a-f]{32})\b/i.exec(cmd);
  if (ab) await assertNotProtected(ab[1].toLowerCase());
  rcon.logPanel(`[${req.staff.name}] > ${cmd}`);
  const out = await rcon.command(cmd);
  if (out) rcon.logPanel(out);
  await audit.log(req, 'rcon.command', { details: cmd });
  ok(res, { output: out });
}));

module.exports = router;
