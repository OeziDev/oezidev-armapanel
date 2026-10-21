'use strict';
// Banlar, notlar, tazminatlar, bekleyen işlemler, koruma listesi, Steam/GUID, admin istatistikleri, loglar.
const express = require('express');
const db = require('../db');
const settings = require('../settings');
const steam = require('../steam');
const pending = require('../pending');
const players = require('../players');
const audit = require('../audit');
const arma = require('../arma');
const rcon = require('../rcon/manager');
const mw = require('../middleware');

const router = express.Router();
const { requirePerm, wrap, can } = mw;
const bad = (res, msg, code = 400) => res.status(code).json({ ok: false, error: msg });
const pidc = () => db.id(db.pidCol());

function moduleGate(name) {
  return (req, res, next) => {
    if (!settings.moduleOn(name)) return res.status(404).render('pages/error', { title: 'Kapalı', code: 404, message: 'Bu modül Ayarlar > Modüller bölümünden kapatılmış.' });
    next();
  };
}

const { NOTE_TYPES } = require('../constants');

// ══ BANLAR ══
// Oyun içi ban (oyunun bans tablosu: oyuncu bağlanınca kontrol edilir, süre dolunca kalkar) + isteğe bağlı BattlEye ban.
const BAN_PRESETS = [[60, '1 saat'], [360, '6 saat'], [1440, '1 gün'], [4320, '3 gün'], [10080, '7 gün'], [43200, '30 gün'], [0, 'Kalıcı']];

async function assertNotProtected(guid) {
  if (!guid) return;
  const row = await db.one('SELECT name FROM panel_protected WHERE guid=?', [guid]);
  if (row) throw mw.userError(`Bu oyuncu koruma listesinde (${row.name || guid}). Önce listeden çıkarın.`, 409);
}

router.get('/bans', requirePerm('bans.view', 'rcon.ban'), wrap(async (req, res) => {
  const gameOn = db.hasTable('bans') && settings.moduleOn('bans') && can(req.staff, 'bans.view');
  const tabs = [];
  if (gameOn) tabs.push('active');
  if (can(req.staff, 'rcon.ban')) tabs.push('be');
  if (can(req.staff, 'bans.view') || can(req.staff, 'rcon.ban')) tabs.push('history');
  const tab = tabs.includes(req.query.tab) ? req.query.tab : tabs[0];
  let gameBans = [];
  if (gameOn && tab === 'active') {
    const join = db.hasTable('players') && db.hasCol('bans', 'pid') ? `LEFT JOIN players p ON p.${pidc()} = b.pid` : '';
    const order = db.hasCol('bans', 'banDate') ? 'b.banDate DESC' : 'b.id DESC';
    gameBans = await db.query(`SELECT b.*${join ? ', p.name AS player_name' : ''}, m.evidence, m.staff_name, m.be AS be_ban,
      ${db.hasCol('bans', 'unbanDate') ? 'GREATEST(TIMESTAMPDIFF(SECOND, NOW(), b.unbanDate), 0)' : 'NULL'} AS left_sec
      FROM bans b ${join} LEFT JOIN panel_ban_meta m ON m.ban_id = b.id ORDER BY ${order} LIMIT 500`);
  }
  let history = [];
  const q = String(req.query.q || '').trim().slice(0, 64);
  if (tab === 'history') {
    const where = q ? (/^\d{17}$/.test(q) ? 'WHERE pid = ?' : 'WHERE player_name LIKE ? OR reason LIKE ?') : '';
    const params = q ? (/^\d{17}$/.test(q) ? [q] : ['%' + q + '%', '%' + q + '%']) : [];
    history = await db.query(`SELECT * FROM panel_ban_meta ${where} ORDER BY id DESC LIMIT 300`, params);
  }
  const prefill = { pid: /^\d{17}$/.test(req.query.pid || '') ? req.query.pid : '', name: String(req.query.name || '').slice(0, 64) };
  res.render('pages/bans', {
    title: 'Banlar', tab, tabs, gameBans, gameOn, history, q, prefill, BAN_PRESETS,
    rconOn: settings.rconConfigured(), canBan: can(req.staff, 'bans.edit') && gameOn,
  });
}));

router.post('/bans', requirePerm('bans.edit'), moduleGate('bans'), wrap(async (req, res) => {
  if (!db.hasTable('bans') || !db.hasCol('bans', 'pid')) return bad(res, 'Oyunun bans tablosu yok.');
  const pid = String(req.body.pid || '').trim();
  if (!steam.isSteamId(pid)) return bad(res, 'Oyuncu seçin (listeden ya da Steam64 ID).');
  const row = await players.get(pid);
  const name = row ? row.name : String(req.body.name || '').slice(0, 64);
  const type = req.body.type === 'ChatBan' ? 'ChatBan' : 'Ban';
  const minutes = Math.max(0, Math.min(5256000, parseInt(req.body.minutes, 10) || 0));
  const reason = rcon.sanitize(req.body.reason, 200);
  if (!reason) return bad(res, 'Ban sebebi zorunlu.');
  const evidence = String(req.body.evidence || '').trim().slice(0, 500);
  if (evidence && !/^https?:\/\/\S+$/i.test(evidence)) return bad(res, 'Kanıt bağlantısı http:// ya da https:// ile başlamalı.');
  const guid = steam.guid(pid);
  await assertNotProtected(guid);
  const perm = minutes === 0;
  const cols = ['pid', 'banType', 'isPerm', 'banTime', 'reason'].filter((c) => db.hasCol('bans', c));
  const vals = { pid, banType: type, isPerm: perm ? 1 : 0, banTime: minutes, reason };
  let sql = `INSERT INTO bans (${cols.map((c) => db.id(c)).join(', ')}`;
  const params = cols.map((c) => vals[c]);
  if (db.hasCol('bans', 'banDate')) sql += ', banDate';
  if (db.hasCol('bans', 'unbanDate')) sql += ', unbanDate';
  sql += `) VALUES (${cols.map(() => '?').join(', ')}`;
  if (db.hasCol('bans', 'banDate')) sql += ', NOW()';
  if (db.hasCol('bans', 'unbanDate')) { sql += ', NOW() + INTERVAL ? MINUTE'; params.push(perm ? 0 : minutes); }
  sql += ')';
  const r = await db.query(sql, params);
  const dur = perm ? 'kalıcı' : (BAN_PRESETS.find(([m]) => m === minutes) || [0, minutes + ' dk'])[1];
  const notes = [];
  // Oyundaysa at (oyun banı bağlanırken kontrol eder)
  const online = rcon.isConnected() ? rcon.findOnline(pid) : null;
  if (online && type === 'Ban') {
    try { await rcon.kick(online.slot, `Ban (${dur}): ${reason}`.slice(0, 120)); notes.push('oyuncu sunucudan atıldı'); } catch (e) { notes.push('atılamadı: ' + e.message); }
  }
  let be = 0;
  if (req.body.be === '1' && type === 'Ban') {
    if (rcon.isConnected()) {
      try { await rcon.addBan(guid, minutes, reason); be = 1; notes.push('BattlEye ban eklendi'); } catch (e) { notes.push('BattlEye ban eklenemedi: ' + e.message); }
    } else notes.push('RCON bağlı değil, BattlEye ban eklenmedi');
  }
  await db.query(
    `INSERT INTO panel_ban_meta (ban_id, pid, player_name, ban_type, minutes, reason, evidence, be, staff_steamid, staff_name, ends_at)
     VALUES (?,?,?,?,?,?,?,?,?,?, ${perm ? 'NULL' : 'NOW() + INTERVAL ? MINUTE'})`,
    [r.insertId, pid, name, type, minutes, reason, evidence, be, req.staff.steamid, req.staff.name, ...(perm ? [] : [minutes])]);
  await audit.log(req, 'ban.add', { target: pid, targetName: name, details: `${type === 'ChatBan' ? 'Chat ban' : 'Ban'} (${dur}): ${reason}${evidence ? ' — kanıt: ' + evidence : ''}` });
  res.json({ ok: true, message: `${name || pid} ${type === 'ChatBan' ? 'chat banı yedi' : 'banlandı'} (${dur})${notes.length ? ' — ' + notes.join(', ') : ''}.`, reload: true });
}));

async function liftMeta(req, meta, why) {
  if (!meta) return '';
  await db.query("UPDATE panel_ban_meta SET status='lifted', closed_at=NOW(), closed_by=? WHERE id=?", [req.staff.name, meta.id]);
  if (!meta.be || !rcon.isConnected()) return meta.be ? ' (RCON bağlı değil: BattlEye banını elle kaldırın)' : '';
  try {
    const g = steam.guid(meta.pid);
    const hit = (await rcon.bans()).find((b) => b.value.toLowerCase() === g);
    if (hit) { await rcon.removeBan(hit.id); return ' BattlEye banı da kaldırıldı.'; }
  } catch (e) { return ' (BattlEye banı kaldırılamadı: ' + e.message + ')'; }
  return why || '';
}

router.post('/bans/game/:id/delete', requirePerm('bans.edit'), moduleGate('bans'), wrap(async (req, res) => {
  if (!db.hasTable('bans')) return bad(res, 'Tablo yok.');
  const b = await db.one('SELECT * FROM bans WHERE id=?', [parseInt(req.params.id, 10)]);
  if (!b) return bad(res, 'Ban bulunamadı.', 404);
  await db.query('DELETE FROM bans WHERE id=?', [b.id]);
  const extraMsg = await liftMeta(req, await db.one("SELECT * FROM panel_ban_meta WHERE ban_id=? AND status='active'", [b.id]));
  await audit.log(req, 'ban.delete', { target: b.pid || '', details: `Oyun içi ban #${b.id} kaldırıldı (${b.reason || ''})` });
  res.json({ ok: true, message: 'Ban kaldırıldı.' + extraMsg, remove: true });
}));

// ══ NOTLAR ══
router.get('/notes', requirePerm('notes.view'), moduleGate('notes'), wrap(async (req, res) => {
  const { page, perPage, offset } = mw.pageParams(req, 30);
  const where = [];
  const params = [];
  const q = String(req.query.q || '').trim().slice(0, 64);
  if (q) { where.push('(player_name LIKE ? OR pid LIKE ? OR staff_name LIKE ? OR text LIKE ?)'); params.push('%' + q + '%', q + '%', '%' + q + '%', '%' + q + '%'); }
  const type = parseInt(req.query.type, 10);
  if (NOTE_TYPES[type]) { where.push('type = ?'); params.push(type); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = Number(await db.scalar(`SELECT COUNT(*) FROM panel_notes ${w}`, params));
  const rows = await db.query(`SELECT * FROM panel_notes ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, perPage, offset]);
  res.render('pages/notes', { title: 'Notlar', rows, total, page, totalPages: Math.max(1, Math.ceil(total / perPage)), q, type: NOTE_TYPES[type] ? type : '' });
}));

router.post('/notes', requirePerm('notes.add'), moduleGate('notes'), wrap(async (req, res) => {
  const pid = String(req.body.pid || '').trim();
  const text = String(req.body.text || '').trim().slice(0, 2000);
  const type = NOTE_TYPES[parseInt(req.body.type, 10)] ? parseInt(req.body.type, 10) : 1;
  if (!pid || !text) return bad(res, 'Oyuncu ve not metni zorunlu.');
  let name = '';
  const p = await players.get(pid);
  if (p) name = p.name;
  else if (!steam.isSteamId(pid)) return bad(res, 'Oyuncu bulunamadı.');
  const r = await db.query('INSERT INTO panel_notes (pid, player_name, type, text, staff_steamid, staff_name) VALUES (?,?,?,?,?,?)', [pid, name.slice(0, 64), type, text, req.staff.steamid, req.staff.name]);
  await audit.log(req, 'note.add', { target: pid, targetName: name, details: `[${NOTE_TYPES[type].label}] ${text}` });
  res.json({ ok: true, message: 'Not eklendi.', id: r.insertId, reload: true });
}));

router.post('/notes/:id/delete', requirePerm('notes.delete'), moduleGate('notes'), wrap(async (req, res) => {
  const n = await db.one('SELECT * FROM panel_notes WHERE id=?', [parseInt(req.params.id, 10)]);
  if (!n) return bad(res, 'Not bulunamadı.', 404);
  await db.query('DELETE FROM panel_notes WHERE id=?', [n.id]);
  await audit.log(req, 'note.delete', { target: n.pid, targetName: n.player_name, details: n.text });
  res.json({ ok: true, message: 'Not silindi.', remove: true });
}));

// ══ TAZMİNATLAR ══
router.get('/reimburse', requirePerm('reimburse.view'), moduleGate('reimburse'), wrap(async (req, res) => {
  const { page, perPage, offset } = mw.pageParams(req, 30);
  const where = [];
  const params = [];
  const q = String(req.query.q || '').trim().slice(0, 64);
  if (q) { where.push('(player_name LIKE ? OR pid LIKE ? OR staff_name LIKE ? OR reason LIKE ?)'); params.push('%' + q + '%', q + '%', '%' + q + '%', '%' + q + '%'); }
  if (['pending', 'paid', 'cancelled', 'legacy'].includes(req.query.status)) { where.push('status = ?'); params.push(req.query.status); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = Number(await db.scalar(`SELECT COUNT(*) FROM panel_reimbursements ${w}`, params));
  const rows = await db.query(`SELECT * FROM panel_reimbursements ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, perPage, offset]);
  const sum = await db.one("SELECT COALESCE(SUM(CASE WHEN status='paid' THEN amount END),0) AS paid, COALESCE(SUM(CASE WHEN status='pending' THEN amount END),0) AS waiting FROM panel_reimbursements");
  res.render('pages/reimburse', { title: 'Tazminatlar', rows, total, page, totalPages: Math.max(1, Math.ceil(total / perPage)), q, status: req.query.status || '', sum, prefill: { pid: req.query.pid || '', name: req.query.name || '' } });
}));

router.post('/reimburse', requirePerm('reimburse.add'), moduleGate('reimburse'), wrap(async (req, res) => {
  const pid = String(req.body.pid || '').trim();
  let amount;
  try { amount = players.parseMoney(req.body.amount); } catch (e) { return bad(res, e.message); }
  const target = req.body.target === 'cash' ? 'cash' : 'bank';
  const reason = String(req.body.reason || '').trim().slice(0, 255);
  if (!pid || !reason) return bad(res, 'Oyuncu ve sebep zorunlu.');
  if (!Number.isInteger(amount) || amount <= 0) return bad(res, 'Geçerli bir tutar girin.');
  const p = await players.get(pid);
  if (!p) return bad(res, 'Oyuncu bulunamadı.');
  const r = await db.query(
    'INSERT INTO panel_reimbursements (pid, player_name, amount, target, reason, staff_steamid, staff_name) VALUES (?,?,?,?,?,?,?)',
    [pid, String(p.name).slice(0, 64), amount, target, reason, req.staff.steamid, req.staff.name]
  );
  await audit.log(req, 'reimburse.add', { target: pid, targetName: p.name, details: `${amount} (${target === 'cash' ? 'nakit' : 'banka'}) — ${reason}` });
  const out = await pending.submit(req, { pid, playerName: p.name, kind: 'add', payload: { field: target === 'cash' ? 'cash' : 'bankacc', amount, reimbursementId: r.insertId } });
  if (out.queued) await db.query('UPDATE panel_reimbursements SET pending_id=? WHERE id=?', [out.id, r.insertId]);
  res.json({ ok: true, reload: true, message: out.queued ? `Tazminat sıraya alındı (${out.reason}). Oyuncu çıkınca hesabına yatacak.` : 'Tazminat oyuncunun hesabına yatırıldı.' });
}));

// ══ BEKLEYEN İŞLEMLER ══
router.get('/pending', requirePerm('pending.manage', 'players.money', 'players.licenses', 'reimburse.view', 'reimburse.add'), wrap(async (req, res) => {
  const tab = req.query.tab === 'done' ? 'done' : 'pending';
  const rows = tab === 'pending'
    ? await db.query("SELECT * FROM panel_pending WHERE status='pending' ORDER BY id DESC LIMIT 300")
    : await db.query("SELECT * FROM panel_pending WHERE status<>'pending' ORDER BY id DESC LIMIT 200");
  for (const r of rows) if (r.status === 'pending') r.waiting = pending.waitingReason(r.pid);
  res.render('pages/pending', { title: 'Bekleyen İşlemler', rows, tab, mode: settings.get('online_mode'), wait: settings.int('offline_wait', 2) });
}));

router.post('/pending/:id/force', requirePerm('pending.manage'), wrap(async (req, res) => {
  await pending.force(req, parseInt(req.params.id, 10));
  res.json({ ok: true, message: 'Uygulandı.', remove: true });
}));

router.post('/pending/:id/cancel', requirePerm('pending.manage'), wrap(async (req, res) => {
  await pending.cancel(req, parseInt(req.params.id, 10));
  res.json({ ok: true, message: 'İptal edildi.', remove: true });
}));

// ══ KORUMA LİSTESİ ══
router.get('/protected', requirePerm('protected.manage'), moduleGate('protected'), wrap(async (req, res) => {
  const rows = await db.query('SELECT * FROM panel_protected ORDER BY id DESC');
  res.render('pages/protected', { title: 'Koruma Listesi', rows });
}));

router.post('/protected', requirePerm('protected.manage'), moduleGate('protected'), wrap(async (req, res) => {
  const input = String(req.body.id || '').trim().toLowerCase();
  let steamid = '';
  let guid = '';
  if (steam.isSteamId(input)) { steamid = input; guid = steam.guid(input); }
  else if (/^[0-9a-f]{32}$/.test(input)) guid = input;
  else return bad(res, 'Steam64 ID (17 hane) ya da BattlEye GUID (32 karakter) girin.');
  let name = String(req.body.name || '').trim().slice(0, 64);
  if (!name && steamid) { const p = await players.get(steamid); if (p) name = p.name; }
  const note = String(req.body.note || '').trim().slice(0, 255);
  const r = await db.query('INSERT IGNORE INTO panel_protected (steamid, guid, name, note, created_by) VALUES (?,?,?,?,?)', [steamid, guid, name, note, req.staff.name]);
  if (!r.affectedRows) return bad(res, 'Bu kişi zaten listede.');
  await audit.log(req, 'protected.add', { target: steamid || guid, targetName: name, details: note });
  res.json({ ok: true, message: 'Koruma listesine eklendi.', reload: true });
}));

router.post('/protected/:id/delete', requirePerm('protected.manage'), moduleGate('protected'), wrap(async (req, res) => {
  const row = await db.one('SELECT * FROM panel_protected WHERE id=?', [parseInt(req.params.id, 10)]);
  if (!row) return bad(res, 'Kayıt bulunamadı.', 404);
  await db.query('DELETE FROM panel_protected WHERE id=?', [row.id]);
  await audit.log(req, 'protected.delete', { target: row.steamid || row.guid, targetName: row.name });
  res.json({ ok: true, message: 'Listeden çıkarıldı.', remove: true });
}));

// ══ STEAM / GUID ══
router.get('/steam', requirePerm('steam.view'), moduleGate('steam'), wrap(async (req, res) => {
  if (!db.hasTable('players')) return res.render('pages/steam', { title: 'Steam / GUID', rows: [], total: 0, page: 1, totalPages: 1, q: '', guidHit: null });
  const { page, perPage, offset } = mw.pageParams(req, 40);
  const q = String(req.query.q || '').trim().slice(0, 64);
  const params = [];
  let w = '';
  let guidHit = null;
  if (/^[0-9a-f]{32}$/i.test(q)) {
    await rcon.refreshGuidMap(true).catch(() => null);
    const hit = rcon.guidMap.get(q.toLowerCase());
    guidHit = hit || false;
    if (hit) { w = `WHERE ${pidc()} = ?`; params.push(hit.pid); } else w = 'WHERE 1=0';
  } else if (q) {
    w = `WHERE name LIKE ? OR ${pidc()} LIKE ?${db.hasCol('players', 'aliases') ? ' OR aliases LIKE ?' : ''}`;
    params.push('%' + q + '%', q + '%');
    if (db.hasCol('players', 'aliases')) params.push('%' + q + '%');
  }
  const total = Number(await db.scalar(`SELECT COUNT(*) FROM players ${w}`, params));
  const rows = (await db.query(`SELECT name, ${pidc()} AS pid${db.hasCol('players', 'aliases') ? ', aliases' : ''} FROM players ${w} ORDER BY name ASC LIMIT ? OFFSET ?`, [...params, perPage, offset]))
    .map((r) => Object.assign(r, { pid: String(r.pid), guid: steam.guid(r.pid), aliasList: arma.stringList(r.aliases).filter((a) => a !== r.name) }));
  res.render('pages/steam', { title: 'Steam / GUID', rows, total, page, totalPages: Math.max(1, Math.ceil(total / perPage)), q, guidHit });
}));

// ══ ADMIN İSTATİSTİKLERİ (oyun içi admin menüsü sayaçları) ══
router.get('/adminstats', requirePerm('adminstats.view'), moduleGate('adminstats'), wrap(async (req, res) => {
  const cols = db.cols('admin');
  const idCol = db.firstCol('admin', ['adminid', 'pid', 'playerid', 'steamid']) || cols[0];
  const numCols = cols.filter((c) => c !== idCol && /int|decimal|double|float/i.test((db.colInfo('admin', c) || {}).type || ''));
  const otherCols = cols.filter((c) => c !== idCol && !numCols.includes(c));
  let sort = numCols.includes(req.query.sort) ? req.query.sort : numCols[0];
  const join = db.hasTable('players') ? `LEFT JOIN players p ON p.${pidc()} = a.${db.id(idCol)}` : '';
  const rows = await db.query(`SELECT a.*${join ? ', p.name AS player_name' : ''} FROM admin a ${join} ${sort ? `ORDER BY a.${db.id(sort)} DESC` : ''} LIMIT 500`);
  res.render('pages/adminstats', { title: 'Admin İstatistikleri', rows, idCol, numCols, otherCols, sort });
}));

// ══ LOGLAR ══
router.get('/logs', requirePerm('logs.view'), wrap(async (req, res) => {
  const { page, perPage, offset } = mw.pageParams(req, 60);
  const where = [];
  const params = [];
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (q) { where.push('(details LIKE ? OR target LIKE ? OR target_name LIKE ? OR staff_name LIKE ?)'); params.push('%' + q + '%', q + '%', '%' + q + '%', '%' + q + '%'); }
  const action = String(req.query.action || '');
  if (audit.ACTIONS[action]) { where.push('action = ?'); params.push(action); }
  const staff = String(req.query.staff || '');
  if (/^\d{17}$/.test(staff)) { where.push('staff_steamid = ?'); params.push(staff); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = Number(await db.scalar(`SELECT COUNT(*) FROM panel_logs ${w}`, params));
  const rows = await db.query(`SELECT * FROM panel_logs ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, perPage, offset]);
  const staffList = await db.query('SELECT steamid, name FROM panel_staff ORDER BY name');
  res.render('pages/logs', { title: 'Loglar', rows, total, page, totalPages: Math.max(1, Math.ceil(total / perPage)), q, action, staff, staffList, ACTIONS: audit.ACTIONS });
}));

module.exports = router;
