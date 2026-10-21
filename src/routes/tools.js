'use strict';
// Zamanlanmış duyurular, veritabanı yedekleri, oyuncu sürümü (rollback) alma.
const express = require('express');
const fs = require('fs');
const db = require('../db');
const settings = require('../settings');
const rcon = require('../rcon/manager');
const audit = require('../audit');
const backup = require('../backup');
const scheduler = require('../scheduler');
const mw = require('../middleware');

const router = express.Router();
const { requirePerm, wrap } = mw;
const bad = (res, msg, code = 400) => res.status(code).json({ ok: false, error: msg });

// ══ DUYURULAR ══
router.get('/announcements', requirePerm('announce.manage'), wrap(async (req, res) => {
  const rows = await db.query('SELECT * FROM panel_announcements ORDER BY id');
  res.render('pages/announcements', { title: 'Duyurular', rows, rconOk: rcon.isConnected(), now: Date.now() });
}));

router.post('/announcements', requirePerm('announce.manage'), wrap(async (req, res) => {
  const text = rcon.sanitize(req.body.text, 200);
  const interval = Math.max(1, Math.min(1440, parseInt(req.body.interval, 10) || 30));
  if (!text) return bad(res, 'Mesaj boş olamaz.');
  const id = parseInt(req.body.id, 10);
  if (id) await db.query('UPDATE panel_announcements SET text=?, interval_min=? WHERE id=?', [text, interval, id]);
  else await db.query('INSERT INTO panel_announcements (text, interval_min, created_by, last_sent) VALUES (?,?,?,?)', [text, interval, req.staff.name, Date.now()]);
  await audit.log(req, 'announce.update', { details: `${id ? 'Düzenlendi' : 'Eklendi'}: "${text}" (${interval} dk)` });
  res.json({ ok: true, message: 'Duyuru kaydedildi.', reload: true });
}));

router.post('/announcements/:id/toggle', requirePerm('announce.manage'), wrap(async (req, res) => {
  await db.query('UPDATE panel_announcements SET enabled = 1 - enabled WHERE id=?', [parseInt(req.params.id, 10)]);
  res.json({ ok: true, message: 'Güncellendi.', reload: true });
}));

router.post('/announcements/:id/delete', requirePerm('announce.manage'), wrap(async (req, res) => {
  const a = await db.one('SELECT * FROM panel_announcements WHERE id=?', [parseInt(req.params.id, 10)]);
  if (!a) return bad(res, 'Bulunamadı.', 404);
  await db.query('DELETE FROM panel_announcements WHERE id=?', [a.id]);
  await audit.log(req, 'announce.update', { details: `Silindi: "${a.text}"` });
  res.json({ ok: true, message: 'Duyuru silindi.', remove: true });
}));

router.post('/announcements/:id/send', requirePerm('announce.manage'), wrap(async (req, res) => {
  const a = await db.one('SELECT * FROM panel_announcements WHERE id=?', [parseInt(req.params.id, 10)]);
  if (!a) return bad(res, 'Bulunamadı.', 404);
  if (!rcon.isConnected()) return bad(res, 'Sunucuya (RCON) bağlı değil.', 503);
  await rcon.say(-1, a.text);
  await db.query('UPDATE panel_announcements SET last_sent=? WHERE id=?', [Date.now(), a.id]);
  rcon.logPanel(`[${req.staff.name}] Duyuru: ${a.text}`);
  res.json({ ok: true, message: 'Duyuru şimdi gönderildi.' });
}));

// ══ YEDEKLER ══
router.post('/settings/backups', requirePerm('settings.manage'), wrap(async (req, res) => {
  const n = (v, min, max, d) => { const x = parseInt(v, 10); return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : d; };
  await settings.setMany({
    backup_enabled: req.body.backup_enabled === '1' ? '1' : '0',
    backup_hour: n(req.body.backup_hour, 0, 23, 5),
    backup_keep: n(req.body.backup_keep, 1, 60, 7),
    snapshot_hour: n(req.body.snapshot_hour, 0, 23, 5),
    snapshot_days: n(req.body.snapshot_days, 1, 365, 14),
  });
  await audit.log(req, 'settings.update', { details: 'Yedek ayarları' });
  res.json({ ok: true, message: 'Yedek ayarları kaydedildi.' });
}));

router.post('/backups/create', requirePerm('backup.manage'), wrap(async (req, res) => {
  const r = await scheduler.runBackup('elle: ' + req.staff.name);
  if (!r.ok) return bad(res, 'Yedek alınamadı: ' + r.error, 500);
  await audit.log(req, 'backup.create', { details: `${r.name} (${Math.round(r.size / 1024)} KB, ${r.rows} satır)` });
  res.json({ ok: true, message: `Yedek alındı: ${r.name} (${(r.size / 1048576).toFixed(1)} MB)`, reload: true });
}));

router.get('/backups/:name', requirePerm('backup.manage'), wrap(async (req, res) => {
  const p = backup.filePath(req.params.name);
  if (!p) return res.status(404).render('pages/error', { title: 'Bulunamadı', code: 404, message: 'Yedek dosyası bulunamadı.' });
  await audit.log(req, 'backup.download', { details: req.params.name });
  res.set('Content-Type', 'application/gzip');
  res.set('Content-Disposition', `attachment; filename="${req.params.name}"`);
  fs.createReadStream(p).pipe(res);
}));

router.post('/backups/:name/delete', requirePerm('backup.manage'), wrap(async (req, res) => {
  if (!backup.remove(req.params.name)) return bad(res, 'Yedek bulunamadı.', 404);
  await audit.log(req, 'backup.create', { details: 'Silindi: ' + req.params.name });
  res.json({ ok: true, message: 'Yedek silindi.', remove: true });
}));

router.post('/snapshots/create', requirePerm('players.rollback', 'backup.manage'), wrap(async (req, res) => {
  const r = await scheduler.runSnapshot('elle: ' + req.staff.name);
  if (!r.ok) return bad(res, r.error);
  res.json({ ok: true, message: `Oyuncu sürümleri alındı: ${r.total} oyuncudan ${r.saved} tanesi değişmişti (${r.ms} ms).` });
}));

module.exports = router;
