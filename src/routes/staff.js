'use strict';
// Personel yönetimi (Steam ID ile) ve kişisel profil.
const express = require('express');
const db = require('../db');
const settings = require('../settings');
const steam = require('../steam');
const permissions = require('../permissions');
const audit = require('../audit');
const mw = require('../middleware');

const router = express.Router();
const { requirePerm, wrap } = mw;
const bad = (res, msg, code = 400) => res.status(code).json({ ok: false, error: msg });

async function superCount(excludeId = 0) {
  return Number(await db.scalar('SELECT COUNT(*) FROM panel_staff WHERE is_super=1 AND active=1 AND id<>?', [excludeId]));
}

function visibleGroups() {
  return permissions.GROUPS.map((g) => ({
    key: g.key, label: g.label,
    perms: g.perms.filter(([, , module]) => !module || settings.moduleOn(module)).map(([key, label]) => ({ key, label })),
  })).filter((g) => g.perms.length);
}

router.get('/staff', requirePerm('staff.manage'), wrap(async (req, res) => {
  const rows = await db.query('SELECT * FROM panel_staff ORDER BY is_super DESC, active DESC, name ASC');
  for (const r of rows) r.permCount = permissions.parse(r.perms).length;
  res.render('pages/staff', { title: 'Personel', rows, totalPerms: permissions.ALL.size });
}));

router.post('/staff', requirePerm('staff.manage'), wrap(async (req, res) => {
  const steamid = String(req.body.steamid || '').trim();
  if (!steam.isSteamId(steamid)) return bad(res, 'Geçersiz Steam64 ID. 17 haneli ve 7656119 ile başlamalı.');
  let name = String(req.body.name || '').trim().slice(0, 64);
  if (await db.one('SELECT id FROM panel_staff WHERE steamid=?', [steamid])) return bad(res, 'Bu Steam ID zaten personel listesinde.');
  let avatar = '';
  const p = await steam.profile(steamid, settings.get('steam_api_key'));
  if (p) { avatar = p.avatar; if (!name) name = p.name; }
  if (!name && db.hasTable('players')) {
    const pl = await db.one(`SELECT name FROM players WHERE ${db.id(db.pidCol())}=? LIMIT 1`, [steamid]);
    if (pl) name = pl.name;
  }
  if (!name) name = 'Personel ' + steamid.slice(-5);
  const r = await db.query('INSERT INTO panel_staff (steamid, name, avatar, is_super, perms, created_by) VALUES (?,?,?,0,?,?)', [steamid, name, avatar, permissions.serialize([]), req.staff.name]);
  await audit.log(req, 'staff.add', { target: steamid, targetName: name });
  res.json({ ok: true, message: 'Personel eklendi. Şimdi yetkilerini seçin.', redirect: '/staff/' + r.insertId });
}));

router.get('/staff/:id', requirePerm('staff.manage'), wrap(async (req, res) => {
  const s = await db.one('SELECT * FROM panel_staff WHERE id=?', [parseInt(req.params.id, 10)]);
  if (!s) return res.status(404).render('pages/error', { title: 'Bulunamadı', code: 404, message: 'Personel bulunamadı.' });
  const readOnly = !!s.is_super && !req.staff.is_super;
  res.render('pages/staff-edit', {
    title: s.name, s, perms: new Set(permissions.parse(s.perms)), groups: visibleGroups(), readOnly,
    myPerms: req.staff.is_super ? null : req.staff._perms, isMe: s.id === req.staff.id,
  });
}));

router.post('/staff/:id', requirePerm('staff.manage'), wrap(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const s = await db.one('SELECT * FROM panel_staff WHERE id=?', [id]);
  if (!s) return bad(res, 'Personel bulunamadı.', 404);
  const meSuper = req.staff.is_super;
  if (s.is_super && !meSuper) return bad(res, 'Süper adminleri sadece süper admin düzenleyebilir.', 403);

  let wanted = req.body.perms;
  if (!Array.isArray(wanted)) wanted = wanted ? [wanted] : [];
  wanted = wanted.filter((k) => permissions.ALL.has(k));
  const old = new Set(permissions.parse(s.perms));
  let next;
  if (meSuper) {
    next = wanted;
  } else {
    // Süper olmayan biri sadece kendi sahip olduğu yetkileri verip alabilir.
    next = [...old].filter((k) => !req.staff._perms.has(k));
    for (const k of wanted) if (req.staff._perms.has(k)) next.push(k);
  }
  let isSuper = s.is_super ? 1 : 0;
  if (meSuper && req.body.is_super !== undefined && id !== req.staff.id) isSuper = req.body.is_super === '1' ? 1 : 0;
  let active = req.body.active === '0' ? 0 : 1;
  if (id === req.staff.id) active = 1;
  if (s.is_super && (!isSuper || !active) && (await superCount(id)) === 0) return bad(res, 'En az bir aktif süper admin kalmalı.');
  const name = String(req.body.name || s.name).trim().slice(0, 64) || s.name;
  const note = String(req.body.note || '').trim().slice(0, 255);

  await db.query('UPDATE panel_staff SET name=?, note=?, perms=?, is_super=?, active=? WHERE id=?', [name, note, permissions.serialize(next), isSuper, active, id]);
  const added = next.filter((k) => !old.has(k));
  const removed = [...old].filter((k) => !next.includes(k));
  const parts = [];
  if (added.length) parts.push('+ ' + added.join(', '));
  if (removed.length) parts.push('− ' + removed.join(', '));
  if (isSuper !== (s.is_super ? 1 : 0)) parts.push(isSuper ? 'süper admin yapıldı' : 'süper adminlik alındı');
  if (active !== s.active) parts.push(active ? 'aktif edildi' : 'askıya alındı');
  await audit.log(req, 'staff.update', { target: s.steamid, targetName: name, details: parts.join(' | ') || 'bilgi güncellendi' });
  res.json({ ok: true, message: 'Kaydedildi. Değişiklik hemen geçerli.' });
}));

router.post('/staff/:id/delete', requirePerm('staff.manage'), wrap(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const s = await db.one('SELECT * FROM panel_staff WHERE id=?', [id]);
  if (!s) return bad(res, 'Personel bulunamadı.', 404);
  if (id === req.staff.id) return bad(res, 'Kendinizi silemezsiniz.');
  if (s.is_super && !req.staff.is_super) return bad(res, 'Süper adminleri sadece süper admin silebilir.', 403);
  if (s.is_super && (await superCount(id)) === 0) return bad(res, 'Son süper admin silinemez.');
  await db.query('DELETE FROM panel_staff WHERE id=?', [id]);
  await audit.log(req, 'staff.delete', { target: s.steamid, targetName: s.name });
  res.json({ ok: true, message: 'Personel silindi.', redirect: '/staff' });
}));

// ── Profil ──
router.get('/profile', wrap(async (req, res) => {
  const myLogs = await db.query('SELECT * FROM panel_logs WHERE staff_steamid=? ORDER BY id DESC LIMIT 15', [req.staff.steamid]);
  res.render('pages/profile', { title: 'Profil', groups: visibleGroups(), myLogs, hasApiKey: !!settings.get('steam_api_key') });
}));

router.post('/profile', wrap(async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 64);
  if (name.length < 2) return bad(res, 'İsim en az 2 karakter olmalı.');
  await db.query('UPDATE panel_staff SET name=? WHERE id=?', [name, req.staff.id]);
  res.json({ ok: true, message: 'İsim güncellendi.', reload: true });
}));

router.post('/profile/refresh', wrap(async (req, res) => {
  const p = await steam.profile(req.staff.steamid, settings.get('steam_api_key'));
  if (!p) return bad(res, 'Steam profili alınamadı (Ayarlar > Steam bölümünde Web API anahtarı girilmiş olmalı).');
  await db.query('UPDATE panel_staff SET name=?, avatar=? WHERE id=?', [p.name, p.avatar, req.staff.id]);
  res.json({ ok: true, message: 'Steam profili güncellendi.', reload: true });
}));

module.exports = router;
