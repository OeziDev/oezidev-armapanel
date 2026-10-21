'use strict';
// Altis Life dünya tabloları: araçlar, çeteler, evler, arananlar, borsa.
const express = require('express');
const db = require('../db');
const settings = require('../settings');
const arma = require('../arma');
const audit = require('../audit');
const mw = require('../middleware');

const router = express.Router();
const { requirePerm, wrap } = mw;

function needs(table, module) {
  return (req, res, next) => {
    if (!db.hasTable(table) || !settings.moduleOn(module)) {
      return res.status(404).render('pages/error', { title: 'Yok', code: 404, message: `Bu modül kapalı ya da veritabanında "${table}" tablosu yok.` });
    }
    next();
  };
}

const bad = (res, msg, code = 400) => res.status(code).json({ ok: false, error: msg });
const pidc = () => db.id(db.pidCol());

// ══ ARAÇLAR ══
router.get('/vehicles', requirePerm('vehicles.view'), needs('vehicles', 'vehicles'), wrap(async (req, res) => {
  const { page, perPage, offset } = mw.pageParams(req, 60);
  const where = [];
  const params = [];
  const plateCol = db.firstCol('vehicles', ['plaka', 'plate']);
  const q = String(req.query.q || '').trim().slice(0, 64);
  if (q) {
    const parts = ['v.classname LIKE ?', 'v.pid LIKE ?'];
    params.push('%' + q + '%', q + '%');
    if (plateCol) { parts.push(`CAST(v.${db.id(plateCol)} AS CHAR) LIKE ?`); params.push('%' + q + '%'); }
    if (db.hasTable('players')) { parts.push('p.name LIKE ?'); params.push('%' + q + '%'); }
    if (/^\d+$/.test(q)) { parts.push('v.id = ?'); params.push(q); }
    where.push('(' + parts.join(' OR ') + ')');
  }
  const side = String(req.query.side || '');
  if (['civ', 'cop', 'med'].includes(side) && db.hasCol('vehicles', 'side')) { where.push('v.side = ?'); params.push(side); }
  const type = String(req.query.type || '');
  if (type && db.hasCol('vehicles', 'type')) { where.push('v.type = ?'); params.push(type); }
  const state = String(req.query.state || '');
  const stateMap = { alive: 'v.alive = 1', destroyed: 'v.alive = 0', impound: 'v.impound = 1', out: 'v.active = 1' };
  if (stateMap[state] && db.hasCol('vehicles', state === 'out' ? 'active' : (state === 'impound' ? 'impound' : 'alive'))) where.push(stateMap[state]);
  const join = db.hasTable('players') ? `LEFT JOIN players p ON p.${pidc()} = v.pid` : '';
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = Number(await db.scalar(`SELECT COUNT(*) FROM vehicles v ${join} ${w}`, params));
  const rows = await db.query(`SELECT v.*${join ? ', p.name AS owner_name' : ''} FROM vehicles v ${join} ${w} ORDER BY v.id DESC LIMIT ? OFFSET ?`, [...params, perPage, offset]);
  const types = db.hasCol('vehicles', 'type') ? (await db.query('SELECT DISTINCT type FROM vehicles ORDER BY type')).map((r) => r.type) : [];
  res.render('pages/vehicles', {
    title: 'Araçlar', rows, total, page, totalPages: Math.max(1, Math.ceil(total / perPage)), q, side, type, state, types, plateCol,
    has: (c) => db.hasCol('vehicles', c),
  });
}));

router.post('/vehicles/:id/update', requirePerm('vehicles.edit'), needs('vehicles', 'vehicles'), wrap(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const field = String(req.body.field || '');
  const v = await db.one('SELECT * FROM vehicles WHERE id=?', [id]);
  if (!v) return bad(res, 'Araç bulunamadı.', 404);
  let value;
  if (['impound', 'alive', 'active'].includes(field) && db.hasCol('vehicles', field)) {
    value = req.body.value === '1' ? 1 : 0;
  } else if (field === 'plaka' && db.hasCol('vehicles', 'plaka')) {
    value = String(req.body.value || '').trim().slice(0, 16);
    if (!value) return bad(res, 'Plaka boş olamaz.');
  } else {
    return bad(res, 'Bu alan düzenlenemez.');
  }
  await db.query(`UPDATE vehicles SET ${db.id(field)}=? WHERE id=?`, [value, id]);
  const labels = { impound: 'Çekilmiş', alive: 'Sağlam', active: 'Dışarıda', plaka: 'Plaka' };
  await audit.log(req, 'vehicle.update', { target: v.pid, details: `#${id} ${v.classname}: ${labels[field]} ${v[field]} → ${value}` });
  res.json({ ok: true, message: 'Araç güncellendi.' });
}));

router.post('/vehicles/:id/transfer', requirePerm('vehicles.edit'), needs('vehicles', 'vehicles'), wrap(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const v = await db.one('SELECT * FROM vehicles WHERE id=?', [id]);
  if (!v) return bad(res, 'Araç bulunamadı.', 404);
  const to = String(req.body.pid || '').trim();
  const pidc = db.id(db.pidCol());
  const target = /^\d{17}$/.test(to) ? await db.one(`SELECT ${pidc} AS pid, name FROM players WHERE ${pidc}=?`, [to]) : null;
  if (!target) return bad(res, 'Hedef oyuncu bulunamadı (Steam64 ID girin ya da listeden seçin).');
  if (String(target.pid) === String(v.pid)) return bad(res, 'Araç zaten bu oyuncunun.');
  await db.query(`UPDATE vehicles SET pid=?${db.hasCol('vehicles', 'active') ? ', active=0' : ''} WHERE id=?`, [String(target.pid), id]);
  await audit.log(req, 'vehicle.update', { target: v.pid, details: `#${id} ${v.classname} devredildi → ${target.name} (${target.pid})` });
  await audit.log(req, 'vehicle.update', { target: String(target.pid), targetName: target.name, details: `#${id} ${v.classname} devralındı` });
  res.json({ ok: true, message: `Araç ${target.name} oyuncusuna devredildi.`, reload: true });
}));

router.post('/vehicles/:id/delete', requirePerm('vehicles.edit'), needs('vehicles', 'vehicles'), wrap(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const v = await db.one('SELECT * FROM vehicles WHERE id=?', [id]);
  if (!v) return bad(res, 'Araç bulunamadı.', 404);
  await db.query('DELETE FROM vehicles WHERE id=?', [id]);
  await audit.log(req, 'vehicle.delete', { target: v.pid, details: `#${id} ${v.classname} (${v.side || ''}) silindi` });
  res.json({ ok: true, message: 'Araç silindi.', remove: true });
}));

// ══ ÇETELER ══
function gangMembers(g) {
  return arma.stringList(g.members).filter((x) => /^\d{17}$/.test(x));
}

router.get('/gangs', requirePerm('gangs.view'), needs('gangs', 'gangs'), wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 64);
  const params = [];
  let w = '';
  const join = db.hasTable('players') ? `LEFT JOIN players p ON p.${pidc()} = g.owner` : '';
  if (q) { w = `WHERE g.name LIKE ? OR g.owner LIKE ?${join ? ' OR p.name LIKE ?' : ''}`; params.push('%' + q + '%', q + '%'); if (join) params.push('%' + q + '%'); }
  const rows = await db.query(`SELECT g.*${join ? ', p.name AS owner_name' : ''} FROM gangs g ${join} ${w} ORDER BY g.active DESC, g.bank DESC LIMIT 500`, params);
  for (const g of rows) g.memberCount = gangMembers(g).length;
  res.render('pages/gangs', { title: 'Çeteler', rows, q });
}));

router.get('/gangs/:id', requirePerm('gangs.view'), needs('gangs', 'gangs'), wrap(async (req, res) => {
  const g = await db.one('SELECT * FROM gangs WHERE id=?', [parseInt(req.params.id, 10)]);
  if (!g) return res.status(404).render('pages/error', { title: 'Bulunamadı', code: 404, message: 'Çete bulunamadı.' });
  const ids = gangMembers(g);
  let members = ids.map((id) => ({ pid: id, name: '' }));
  if (ids.length && db.hasTable('players')) {
    const rows = await db.query(`SELECT ${pidc()} AS pid, name, last_seen FROM players WHERE ${pidc()} IN (${ids.map(() => '?').join(',')})`, ids);
    const map = new Map(rows.map((r) => [String(r.pid), r]));
    members = ids.map((id) => ({ pid: id, name: map.has(id) ? map.get(id).name : '', last_seen: map.has(id) ? map.get(id).last_seen : '' }));
  }
  res.render('pages/gang', { title: g.name, g, members });
}));

router.post('/gangs/:id/update', requirePerm('gangs.edit'), needs('gangs', 'gangs'), wrap(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const g = await db.one('SELECT * FROM gangs WHERE id=?', [id]);
  if (!g) return bad(res, 'Çete bulunamadı.', 404);
  const field = String(req.body.field || '');
  let value;
  if (field === 'maxmembers') {
    value = parseInt(req.body.value, 10);
    if (!Number.isInteger(value) || value < 1 || value > 500) return bad(res, 'Üye limiti 1-500 arası olmalı.');
  } else if (field === 'bank') {
    try { value = require('../players').parseMoney(req.body.value); } catch (e) { return bad(res, e.message); }
    if (value < 0 || value > 2147483647) return bad(res, 'Geçersiz tutar.');
  } else if (field === 'active') {
    value = req.body.value === '1' ? 1 : 0;
  } else if (field === 'name') {
    value = String(req.body.value || '').trim().slice(0, 32);
    if (!value) return bad(res, 'İsim boş olamaz.');
  } else {
    return bad(res, 'Bu alan düzenlenemez.');
  }
  await db.query(`UPDATE gangs SET ${db.id(field)}=? WHERE id=?`, [value, id]);
  await audit.log(req, 'gang.update', { target: String(id), targetName: g.name, details: `${field}: ${g[field]} → ${value}` });
  res.json({ ok: true, message: 'Çete güncellendi. (Çete üyeleri online ise oyun eski değeri geri yazabilir.)' });
}));

router.post('/gangs/:id/remove-member', requirePerm('gangs.edit'), needs('gangs', 'gangs'), wrap(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const g = await db.one('SELECT * FROM gangs WHERE id=?', [id]);
  if (!g) return bad(res, 'Çete bulunamadı.', 404);
  const pid = String(req.body.pid || '');
  if (pid === String(g.owner)) return bad(res, 'Çete lideri çıkarılamaz.');
  const list = gangMembers(g);
  if (!list.includes(pid)) return bad(res, 'Bu kişi çetede değil.');
  const next = list.filter((x) => x !== pid);
  await db.query('UPDATE gangs SET members=? WHERE id=?', [arma.formatLike(g.members, next), id]);
  await audit.log(req, 'gang.update', { target: pid, targetName: g.name, details: 'Üye çeteden çıkarıldı' });
  res.json({ ok: true, message: 'Üye çıkarıldı.', remove: true });
}));

// ══ EVLER ══
router.get('/houses', requirePerm('houses.view'), needs('houses', 'houses'), wrap(async (req, res) => {
  const { page, perPage, offset } = mw.pageParams(req, 60);
  const join = db.hasTable('players') ? `LEFT JOIN players p ON p.${pidc()} = h.pid` : '';
  const where = [];
  const params = [];
  const q = String(req.query.q || '').trim().slice(0, 64);
  if (q) { where.push(`(h.pid LIKE ?${join ? ' OR p.name LIKE ?' : ''}${/^\d+$/.test(q) ? ' OR h.id = ?' : ''})`); params.push(q + '%'); if (join) params.push('%' + q + '%'); if (/^\d+$/.test(q)) params.push(q); }
  if (req.query.owned === '1') where.push('h.owned = 1');
  if (req.query.owned === '0') where.push('h.owned = 0');
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = Number(await db.scalar(`SELECT COUNT(*) FROM houses h ${join} ${w}`, params));
  const rows = await db.query(`SELECT h.*${join ? ', p.name AS owner_name' : ''} FROM houses h ${join} ${w} ORDER BY h.id DESC LIMIT ? OFFSET ?`, [...params, perPage, offset]);
  if (db.hasTable('containers') && rows.length) {
    const pids = [...new Set(rows.map((r) => r.pid))];
    const cnt = await db.query(`SELECT pid, COUNT(*) AS n FROM containers WHERE pid IN (${pids.map(() => '?').join(',')}) GROUP BY pid`, pids);
    const m = new Map(cnt.map((r) => [String(r.pid), r.n]));
    for (const r of rows) r.containers = m.get(String(r.pid)) || 0;
  }
  for (const r of rows) r.coords = arma.numberList(r.pos).slice(0, 2).map((n) => Math.round(n)).join(' / ');
  res.render('pages/houses', { title: 'Evler', rows, total, page, totalPages: Math.max(1, Math.ceil(total / perPage)), q, owned: req.query.owned || '', hasContainers: db.hasTable('containers') });
}));

router.post('/houses/:id/update', requirePerm('houses.edit'), needs('houses', 'houses'), wrap(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const h = await db.one('SELECT * FROM houses WHERE id=?', [id]);
  if (!h) return bad(res, 'Ev bulunamadı.', 404);
  const field = String(req.body.field || '');
  if (!['owned', 'garage'].includes(field) || !db.hasCol('houses', field)) return bad(res, 'Bu alan düzenlenemez.');
  const value = req.body.value === '1' ? 1 : 0;
  await db.query(`UPDATE houses SET ${db.id(field)}=? WHERE id=?`, [value, id]);
  await audit.log(req, 'house.update', { target: h.pid, details: `Ev #${id}: ${field} ${h[field]} → ${value}` });
  res.json({ ok: true, message: 'Ev güncellendi.' });
}));

// ══ ARANANLAR ══
router.get('/wanted', requirePerm('wanted.view'), needs('wanted', 'wanted'), wrap(async (req, res) => {
  const all = req.query.all === '1';
  const hasActive = db.hasCol('wanted', 'active');
  const rows = await db.query(`SELECT * FROM wanted ${hasActive && !all ? 'WHERE active=1' : ''} ORDER BY wantedBounty DESC LIMIT 500`);
  for (const r of rows) r.crimes = arma.stringList(r.wantedCrimes);
  res.render('pages/wanted', { title: 'Arananlar', rows, all, hasActive });
}));

router.post('/wanted/:id/clear', requirePerm('wanted.edit'), needs('wanted', 'wanted'), wrap(async (req, res) => {
  const w = await db.one('SELECT * FROM wanted WHERE wantedID=?', [String(req.params.id)]);
  if (!w) return bad(res, 'Kayıt bulunamadı.', 404);
  if (db.hasCol('wanted', 'active')) await db.query('UPDATE wanted SET active=0, wantedBounty=0 WHERE wantedID=?', [w.wantedID]);
  else await db.query('DELETE FROM wanted WHERE wantedID=?', [w.wantedID]);
  await audit.log(req, 'wanted.clear', { target: w.wantedID, targetName: w.wantedName, details: `Ödül: ${w.wantedBounty}` });
  res.json({ ok: true, message: 'Aranma kaydı temizlendi.', remove: true });
}));

// ══ BORSA ══
router.get('/borsa', requirePerm('borsa.view'), needs('borsa', 'borsa'), wrap(async (req, res) => {
  const rows = await db.query('SELECT * FROM borsa ORDER BY item ASC');
  res.render('pages/borsa', { title: 'Borsa', rows, has: (c) => db.hasCol('borsa', c) });
}));

router.post('/borsa/update', requirePerm('borsa.edit'), needs('borsa', 'borsa'), wrap(async (req, res) => {
  const item = String(req.body.item || req.query.item || '');
  const row = await db.one('SELECT * FROM borsa WHERE item=?', [item]);
  if (!row) return bad(res, 'Ürün bulunamadı.', 404);
  let price;
  try { price = require('../players').parseMoney(req.body.value); } catch (e) { return bad(res, e.message); }
  if (!Number.isInteger(price) || price < 0 || price > 2147483647) return bad(res, 'Geçersiz fiyat.');
  if (db.hasCol('borsa', 'oldPrice')) await db.query('UPDATE borsa SET oldPrice=price, price=? WHERE item=?', [price, item]);
  else await db.query('UPDATE borsa SET price=? WHERE item=?', [price, item]);
  await audit.log(req, 'borsa.update', { target: item, details: `${row.price} → ${price}` });
  res.json({ ok: true, message: 'Fiyat güncellendi.' });
}));

module.exports = router;
