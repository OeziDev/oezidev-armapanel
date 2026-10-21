'use strict';
const express = require('express');
const db = require('../db');
const settings = require('../settings');
const players = require('../players');
const pending = require('../pending');
const audit = require('../audit');
const rcon = require('../rcon/manager');
const steam = require('../steam');
const arma = require('../arma');
const mw = require('../middleware');

const router = express.Router();
const { requirePerm, wrap, can } = mw;

const SORTS = {
  last_seen: 'last_seen', name: 'name', cash: 'cash', bank: 'bankacc', cop: 'coplevel', medic: 'mediclevel', admin: 'adminlevel', joined: 'insert_time',
};

function needsTable(req, res, next) {
  if (!db.hasTable('players')) return res.status(404).render('pages/error', { title: 'Yok', code: 404, message: 'Bu veritabanında "players" tablosu bulunamadı.' });
  next();
}

router.get('/players', requirePerm('players.view'), needsTable, wrap(async (req, res) => {
  const { page, perPage, offset } = mw.pageParams(req, 50);
  const pidc = db.pidCol();
  const where = [];
  const params = [];
  const q = String(req.query.q || '').trim().slice(0, 64);
  if (q) {
    const parts = ['name LIKE ?', `${db.id(pidc)} LIKE ?`];
    params.push('%' + q + '%', q + '%');
    if (db.hasCol('players', 'aliases')) { parts.push('aliases LIKE ?'); params.push('%' + q + '%'); }
    if (db.hasCol('players', 'uid') && /^\d+$/.test(q)) { parts.push('uid = ?'); params.push(q); }
    where.push('(' + parts.join(' OR ') + ')');
  }
  const role = String(req.query.role || '');
  const roleMap = { cop: "coplevel <> '0'", medic: "mediclevel <> '0'", admin: "adminlevel <> '0'", blacklist: 'blacklist = 1' };
  const donCol = db.donatorCol();
  if (donCol) roleMap.donator = `${db.id(donCol)} <> '0'`;
  if (roleMap[role]) where.push(roleMap[role]);
  if (req.query.online === '1') {
    const pids = rcon.players.map((p) => p.pid).filter(Boolean);
    if (!pids.length) where.push('1=0');
    else { where.push(`${db.id(pidc)} IN (${pids.map(() => '?').join(',')})`); params.push(...pids); }
  }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  let sortKey = SORTS[req.query.sort] ? req.query.sort : 'last_seen';
  let sortCol = SORTS[sortKey];
  if (!db.hasCol('players', sortCol)) { sortKey = 'name'; sortCol = 'name'; }
  const dir = req.query.dir === 'asc' ? 'ASC' : 'DESC';
  const numeric = ['coplevel', 'mediclevel', 'adminlevel'].includes(sortCol) ? `CAST(${db.id(sortCol)} AS UNSIGNED)` : db.id(sortCol);

  const total = Number(await db.scalar(`SELECT COUNT(*) FROM players ${w}`, params));
  const rows = await db.query(`SELECT * FROM players ${w} ORDER BY ${numeric} ${dir} LIMIT ? OFFSET ?`, [...params, perPage, offset]);
  const list = rows.map((r) => {
    const pid = String(r[pidc]);
    return {
      pid, name: r.name, uid: r.uid, cash: r.cash, bankacc: r.bankacc,
      coplevel: r.coplevel, mediclevel: r.mediclevel, adminlevel: r.adminlevel,
      donator: donCol ? r[donCol] : null, blacklist: r.blacklist, last_seen: r.last_seen,
      status: rcon.playerStatus(pid),
    };
  });
  res.render('pages/players', {
    title: 'Oyuncular', list, total, page, totalPages: Math.max(1, Math.ceil(total / perPage)),
    q, role, sortKey, dir, fields: players.fields(), hasDonator: !!donCol,
  });
}));

// Otomatik tamamlama (notlar, tazminat, personel ekleme, koruma listesi)
router.get('/players/search.json', requirePerm('players.view', 'notes.add', 'reimburse.add', 'staff.manage', 'protected.manage'), wrap(async (req, res) => {
  if (!db.hasTable('players')) return res.json({ ok: true, results: [] });
  const q = String(req.query.q || '').trim().slice(0, 64);
  if (q.length < 2) return res.json({ ok: true, results: [] });
  const pidc = db.id(db.pidCol());
  const rows = await db.query(
    `SELECT name, ${pidc} AS pid FROM players WHERE name LIKE ? OR ${pidc} LIKE ? ${db.hasCol('players', 'aliases') ? 'OR aliases LIKE ?' : ''} ORDER BY ${db.hasCol('players', 'last_seen') ? 'last_seen DESC' : 'name'} LIMIT 12`,
    db.hasCol('players', 'aliases') ? ['%' + q + '%', q + '%', '%' + q + '%'] : ['%' + q + '%', q + '%']
  );
  res.json({ ok: true, results: rows.map((r) => ({ pid: String(r.pid), name: r.name })) });
}));

router.get('/players/:pid', requirePerm('players.view'), needsTable, wrap(async (req, res) => {
  const row = await players.get(req.params.pid);
  if (!row) return res.status(404).render('pages/error', { title: 'Bulunamadı', code: 404, message: 'Oyuncu bulunamadı.' });
  const pid = players.pidOf(row);
  const pidc = db.pidCol();
  const donCol = db.donatorCol();
  const guid = steam.guid(pid);
  const online = rcon.findOnline(pid);
  const status = rcon.playerStatus(pid);

  const licenses = [];
  for (const [col, label] of players.licenseCols()) licenses.push({ col, label, list: await players.licenseView(row, col) });

  const gear = can(req.staff, 'players.gear')
    ? ['civ_gear', 'cop_gear', 'med_gear'].filter((c) => db.hasCol('players', c)).map((c) => ({ col: c, label: { civ_gear: 'Sivil', cop_gear: 'Polis', med_gear: 'Medic' }[c], items: arma.gearItems(row[c]) }))
    : [];

  const extra = {};
  if (db.hasTable('vehicles') && can(req.staff, 'vehicles.view')) {
    extra.vehicles = await db.query('SELECT * FROM vehicles WHERE pid=? ORDER BY id DESC LIMIT 100', [pid]);
  }
  if (db.hasTable('houses') && can(req.staff, 'houses.view')) {
    extra.houses = await db.query('SELECT * FROM houses WHERE pid=? ORDER BY id DESC LIMIT 50', [pid]);
  }
  if (db.hasTable('gangs') && can(req.staff, 'gangs.view')) {
    extra.gangs = (await db.query('SELECT * FROM gangs WHERE owner=? OR members LIKE ? LIMIT 5', [pid, '%' + pid + '%']))
      .map((g) => Object.assign(g, { isOwner: String(g.owner) === pid }));
  }
  if (db.hasTable('wanted') && can(req.staff, 'wanted.view')) {
    extra.wanted = await db.one(`SELECT * FROM wanted WHERE wantedID=? ${db.hasCol('wanted', 'active') ? 'AND active=1' : ''} LIMIT 1`, [pid]);
  }
  if (can(req.staff, 'notes.view')) extra.notes = await db.query('SELECT * FROM panel_notes WHERE pid=? ORDER BY id DESC LIMIT 100', [pid]);
  extra.pending = await db.query("SELECT * FROM panel_pending WHERE pid=? AND status='pending' ORDER BY id DESC", [pid]);
  if (can(req.staff, 'reimburse.view')) extra.reimbursements = await db.query('SELECT * FROM panel_reimbursements WHERE pid=? ORDER BY id DESC LIMIT 20', [pid]);
  if (can(req.staff, 'logs.view')) extra.logs = await db.query('SELECT * FROM panel_logs WHERE target=? ORDER BY id DESC LIMIT 25', [pid]);
  const glCats = settings.moduleOn('gamelog') ? require('../gamelog').allowedCats((p) => can(req.staff, p)) : [];
  if (glCats.length) {
    extra.gamelog = await db.query(`SELECT * FROM panel_gamelog WHERE (pid = ? OR tpid = ?) AND cat IN (${glCats.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 25`, [pid, pid, ...glCats]);
  }
  extra.protected = await db.one('SELECT * FROM panel_protected WHERE guid=?', [guid]);

  // Ev depoları
  if (db.hasTable('containers') && can(req.staff, 'houses.view')) {
    extra.containers = (await db.query(`SELECT * FROM containers WHERE pid=? ${db.hasCol('containers', 'owned') ? 'AND owned=1' : ''} ORDER BY id LIMIT 30`, [pid]))
      .map((c) => {
        const items = new Map();
        for (const it of [...arma.gearItems(c.inventory), ...arma.gearItems(c.gear)]) items.set(it.name, (items.get(it.name) || 0) + it.count);
        return { id: c.id, classname: c.classname, pos: c.pos, items: [...items].map(([name, count]) => ({ name, count })) };
      });
  }
  // Geri alma sürümleri
  if (can(req.staff, 'players.rollback')) extra.versions = await require('../rollback').versions(pid);
  // Para akışı (kimden geldi, hangi işten kazandı) ve cihazlar
  const flowDays = [1, 7, 30, 90].includes(Number(req.query.flow)) ? Number(req.query.flow) : 7;
  if (glCats.includes('para')) extra.flow = await require('../flow').player(pid, flowDays);
  if (glCats.length) extra.devices = await require('../devices').forPlayer(pid);
  // Risk kartı
  extra.risk = await riskCard(pid, guid, extra.devices || []);

  const aliases = db.hasCol('players', 'aliases') ? arma.stringList(row.aliases).filter((a) => a !== row.name) : [];
  const playtime = db.hasCol('players', 'playtime') ? arma.numberList(row.playtime) : [];

  const sug = (can(req.staff, 'players.gear_edit') || can(req.staff, 'vehicles.edit')) ? await suggestions() : { items: [], virtual: [], vehicles: [] };
  res.render('pages/player', {
    title: row.name, p: row, pid, pidc, guid, online, status, licenses, gear, extra, aliases, playtime, sug,
    ROLLBACK_PARTS: require('../rollback').PARTS,
    fields: players.fields(), donCol, onlineMode: settings.get('online_mode'), rconOn: settings.rconConfigured(),
  });
}));

// Oyuncunun geçmişinden tek bakışta risk özeti
async function riskCard(pid, guid, devs = []) {
  const r = { alarms: 0, kicks: 0, hile: 0, bans: 0, activeBans: [], notes: {}, sameIp: [], reimb: 0, sameDevice: [], bannedDevice: 0 };
  const dm = new Map();
  for (const d of devs) for (const o of d.others) if (!dm.has(String(o.pid))) dm.set(String(o.pid), o);
  r.sameDevice = [...dm.values()];
  r.bannedDevice = r.sameDevice.filter((o) => o.banned).length;
  const has = (t) => db.hasTable(t);
  if (has('panel_gamelog')) {
    const g = await db.one(`SELECT
      SUM(flag = 1 AND created_at > NOW() - INTERVAL 30 DAY) AS alarms,
      SUM(action = 'kick') AS kicks,
      SUM(cat = 'hile') AS hile
      FROM panel_gamelog WHERE pid = ? OR tpid = ?`, [pid, pid]);
    r.alarms = Number(g.alarms) || 0; r.kicks = Number(g.kicks) || 0; r.hile = Number(g.hile) || 0;
    const ip = await db.query("SELECT pid, name, tpid, tname FROM panel_gamelog WHERE action = 'multi' AND (pid = ? OR tpid = ?) ORDER BY id DESC LIMIT 50", [pid, pid]);
    const seen = new Map();
    for (const x of ip) {
      const [op, on] = x.pid === pid ? [x.tpid, x.tname] : [x.pid, x.name];
      if (op && op !== pid && !seen.has(op)) seen.set(op, on || op);
    }
    r.sameIp = [...seen].map(([p, n]) => ({ pid: p, name: n }));
  }
  r.bans = Number(await db.scalar('SELECT COUNT(*) FROM panel_ban_meta WHERE pid = ?', [pid])) || 0;
  r.bans += Number(await db.scalar("SELECT COUNT(*) FROM panel_logs WHERE action = 'rcon.ban' AND target IN (?, ?)", [pid, guid])) || 0;
  if (has('bans') && db.hasCol('bans', 'pid')) r.activeBans = await db.query('SELECT * FROM bans WHERE pid = ?', [pid]);
  for (const n of await db.query('SELECT type, COUNT(*) AS c FROM panel_notes WHERE pid = ? GROUP BY type', [pid])) r.notes[n.type] = Number(n.c);
  r.reimb = Number(await db.scalar("SELECT COUNT(*) FROM panel_reimbursements WHERE pid = ? AND status <> 'cancelled'", [pid])) || 0;
  const score = r.alarms * 2 + r.kicks + r.hile * 5 + r.bans * 5 + (r.notes[1] || 0) * 2 + (r.notes[2] || 0) + (r.notes[3] || 0) * 4 + r.sameIp.length * 3 + r.activeBans.length * 5 + r.sameDevice.length * 4 + r.bannedDevice * 10;
  r.score = score;
  r.level = score >= 15 ? 'high' : score >= 5 ? 'mid' : 'low';
  return r;
}

// Envanter ve araç önerileri (veritabanında geçen sınıf adları, 10 dk önbellek)
const suggestCache = { t: 0, items: [], virtual: [], vehicles: [] };
async function suggestions() {
  if (Date.now() - suggestCache.t < 10 * 60 * 1000) return suggestCache;
  const items = new Map();
  const virtual = new Set(Object.keys(require('../items').TR || {}));
  const gearCols = ['civ_gear', 'cop_gear', 'med_gear'].filter((c) => db.hasCol('players', c));
  if (gearCols.length) {
    const rows = await db.query(`SELECT ${gearCols.map((c) => db.id(c)).join(', ')} FROM players ORDER BY ${db.id(db.pidCol())} DESC LIMIT 3000`);
    for (const r of rows) {
      for (const c of gearCols) {
        const v = arma.safeParse(r[c], null);
        if (Array.isArray(v) && Array.isArray(v[16])) for (const p of v[16]) if (Array.isArray(p) && typeof p[0] === 'string') virtual.add(p[0]);
        for (const it of arma.gearItems(r[c])) items.set(it.name, (items.get(it.name) || 0) + 1);
      }
    }
  }
  for (const v of virtual) items.delete(v);
  suggestCache.items = [...items].sort((a, b) => b[1] - a[1]).slice(0, 1500).map(([n]) => n);
  suggestCache.virtual = [...virtual].sort();
  suggestCache.vehicles = db.hasTable('vehicles')
    ? await db.query('SELECT classname, type, side, COUNT(*) AS n FROM vehicles GROUP BY classname, type, side ORDER BY n DESC LIMIT 400')
    : [];
  suggestCache.t = Date.now();
  return suggestCache;
}

function resultMessage(r) {
  if (r.queued) return { ok: true, queued: true, message: `Sıraya alındı: ${r.summary} — ${r.reason}. Oyuncu çıkınca otomatik uygulanacak.` };
  return { ok: true, applied: true, message: r.note ? `${r.summary}. ${r.note}` : `Kaydedildi: ${r.summary}` };
}

router.post('/players/:pid/set', requirePerm('players.view'), wrap(async (req, res) => {
  const field = players.fields()[req.body.field];
  if (!field) return res.status(400).json({ ok: false, error: 'Bu alan düzenlenemez.' });
  if (!can(req.staff, field.perm)) return res.status(403).json({ ok: false, error: 'Bu alanı düzenleme yetkiniz yok.' });
  const row = await players.get(req.params.pid);
  if (!row) return res.status(404).json({ ok: false, error: 'Oyuncu bulunamadı.' });
  let value;
  try { value = players.normalize(field, req.body.value); } catch (e) { return res.status(400).json({ ok: false, error: e.message }); }
  const r = await pending.submit(req, { pid: players.pidOf(row), playerName: row.name, kind: 'set', payload: { field: req.body.field, value } });
  res.json(resultMessage(r));
}));

router.post('/players/:pid/add', requirePerm('players.money'), wrap(async (req, res) => {
  const fieldKey = req.body.field === 'cash' ? 'cash' : 'bankacc';
  let amount;
  try { amount = players.parseMoney(req.body.amount); } catch (e) { return res.status(400).json({ ok: false, error: e.message }); }
  if (amount === 0) return res.status(400).json({ ok: false, error: 'Geçerli bir tutar girin (eksi değer para düşer).' });
  const row = await players.get(req.params.pid);
  if (!row) return res.status(404).json({ ok: false, error: 'Oyuncu bulunamadı.' });
  const r = await pending.submit(req, { pid: players.pidOf(row), playerName: row.name, kind: 'add', payload: { field: fieldKey, amount } });
  res.json(resultMessage(r));
}));

router.post('/players/:pid/license', requirePerm('players.licenses'), wrap(async (req, res) => {
  const column = String(req.body.column || '');
  const key = String(req.body.key || '');
  if (!players.licenseCols().some(([c]) => c === column) || !/^license_[A-Za-z0-9_]+$/.test(key)) return res.status(400).json({ ok: false, error: 'Geçersiz lisans.' });
  const row = await players.get(req.params.pid);
  if (!row) return res.status(404).json({ ok: false, error: 'Oyuncu bulunamadı.' });
  const value = req.body.value === '1' || req.body.value === true || req.body.value === 1;
  const r = await pending.submit(req, { pid: players.pidOf(row), playerName: row.name, kind: 'license', payload: { column, key, value } });
  res.json(resultMessage(r));
}));

router.post('/players/:pid/gear', requirePerm('players.gear_edit'), wrap(async (req, res) => {
  const column = String(req.body.column || '');
  if (!['civ_gear', 'cop_gear', 'med_gear'].includes(column) || !db.hasCol('players', column)) return res.status(400).json({ ok: false, error: 'Geçersiz envanter.' });
  const row = await players.get(req.params.pid);
  if (!row) return res.status(404).json({ ok: false, error: 'Oyuncu bulunamadı.' });
  const pid = players.pidOf(row);
  if (req.body.clear === '1') {
    const r = await pending.submit(req, { pid, playerName: row.name, kind: 'gear_clear', payload: { column } });
    return res.json({ ...resultMessage(r), reload: true });
  }
  const item = String(req.body.item || '').trim();
  if (!item || item.length > 128) return res.status(400).json({ ok: false, error: 'Eşya seçilmedi.' });
  const count = Math.max(0, parseInt(req.body.count, 10) || 0);
  // Önce şimdiki veride dene: eşya yoksa ya da veri okunamıyorsa hiç sıraya alma
  try { arma.removeGearItem(row[column], item, count); } catch (e) { return res.status(400).json({ ok: false, error: e.message }); }
  const r = await pending.submit(req, { pid, playerName: row.name, kind: 'gear_remove', payload: { column, item, count } });
  res.json({ ...resultMessage(r), reload: true });
}));

router.post('/players/:pid/gear-add', requirePerm('players.gear_edit'), wrap(async (req, res) => {
  const column = String(req.body.column || '');
  if (!['civ_gear', 'cop_gear', 'med_gear'].includes(column) || !db.hasCol('players', column)) return res.status(400).json({ ok: false, error: 'Geçersiz envanter.' });
  const row = await players.get(req.params.pid);
  if (!row) return res.status(404).json({ ok: false, error: 'Oyuncu bulunamadı.' });
  const item = String(req.body.item || '').trim();
  const count = Math.max(1, Math.min(500, parseInt(req.body.count, 10) || 1));
  const target = ['auto', 'uniform', 'vest', 'backpack', 'virtual'].includes(req.body.target) ? req.body.target : 'auto';
  try { arma.addGearItem(row[column], item, count, target); } catch (e) { return res.status(400).json({ ok: false, error: e.message }); }
  const r = await pending.submit(req, { pid: players.pidOf(row), playerName: row.name, kind: 'gear_add', payload: { column, item, count, target } });
  res.json({ ...resultMessage(r), reload: true });
}));

router.get('/players/:pid/rollback/:hid', requirePerm('players.rollback'), wrap(async (req, res) => {
  const pv = await require('../rollback').preview(req.params.pid, parseInt(req.params.hid, 10));
  if (!pv) return res.status(404).json({ ok: false, error: 'Sürüm bulunamadı.' });
  res.json({ ok: true, ...pv });
}));

router.post('/players/:pid/rollback', requirePerm('players.rollback'), wrap(async (req, res) => {
  const row = await players.get(req.params.pid);
  if (!row) return res.status(404).json({ ok: false, error: 'Oyuncu bulunamadı.' });
  const pid = players.pidOf(row);
  const hid = parseInt(req.body.hid, 10);
  let parts = req.body.parts;
  if (!Array.isArray(parts)) parts = parts ? [parts] : [];
  parts = parts.filter((x) => require('../rollback').PARTS[x]);
  if (!parts.length) return res.status(400).json({ ok: false, error: 'En az bir bölüm seç (para, envanter…).' });
  const v = await db.one('SELECT id, taken_at FROM panel_player_history WHERE id = ? AND pid = ?', [hid, pid]);
  if (!v) return res.status(404).json({ ok: false, error: 'Sürüm bulunamadı.' });
  const r = await pending.submit(req, { pid, playerName: row.name, kind: 'rollback', payload: { hid, parts, when: v.taken_at } });
  res.json({ ...resultMessage(r), reload: true });
}));

router.post('/players/:pid/vehicles', requirePerm('vehicles.edit'), wrap(async (req, res) => {
  if (!db.hasTable('vehicles')) return res.status(404).json({ ok: false, error: 'vehicles tablosu yok.' });
  const row = await players.get(req.params.pid);
  if (!row) return res.status(404).json({ ok: false, error: 'Oyuncu bulunamadı.' });
  const classname = String(req.body.classname || '').trim();
  if (!/^[A-Za-z0-9_]{2,64}$/.test(classname)) return res.status(400).json({ ok: false, error: 'Geçersiz araç sınıf adı.' });
  const side = ['civ', 'cop', 'med'].includes(req.body.side) ? req.body.side : 'civ';
  const type = ['Car', 'Air', 'Ship'].includes(req.body.type) ? req.body.type : 'Car';
  const pid = players.pidOf(row);
  const v = {
    side, classname, type, pid, alive: 1, blacklist: 0, active: 0,
    plate: 100000 + Math.floor(Math.random() * 899999), color: Math.max(0, parseInt(req.body.color, 10) || 0),
    inventory: '"[[],0]"', gear: '"[]"', fuel: 1, damage: '"[]"',
  };
  const keys = Object.keys(v).filter((k) => db.hasCol('vehicles', k));
  const r = await db.query(`INSERT INTO vehicles (${keys.map((k) => db.id(k)).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, keys.map((k) => v[k]));
  await audit.log(req, 'vehicle.give', { target: pid, targetName: row.name, details: `#${r.insertId} ${classname} (${side}, ${type}) verildi` });
  res.json({ ok: true, message: `${classname} garajına eklendi.`, reload: true });
}));

router.post('/containers/:id/item', requirePerm('houses.edit'), wrap(async (req, res) => {
  const c = db.hasTable('containers') ? await db.one('SELECT id, pid, inventory, gear FROM containers WHERE id = ?', [parseInt(req.params.id, 10)]) : null;
  if (!c) return res.status(404).json({ ok: false, error: 'Ev deposu bulunamadı.' });
  const owner = await players.get(c.pid);
  if (req.body.clear === '1') {
    const r = await pending.submit(req, { pid: String(c.pid), playerName: owner ? owner.name : '', kind: 'container_clear', payload: { id: c.id } });
    return res.json({ ...resultMessage(r), reload: true });
  }
  const item = String(req.body.item || '').trim();
  if (!item) return res.status(400).json({ ok: false, error: 'Eşya seçilmedi.' });
  const count = Math.max(0, parseInt(req.body.count, 10) || 0);
  const r = await pending.submit(req, { pid: String(c.pid), playerName: owner ? owner.name : '', kind: 'container_item', payload: { id: c.id, item, count } });
  res.json({ ...resultMessage(r), reload: true });
}));

router.post('/players/:pid/licenses-all', requirePerm('players.licenses'), wrap(async (req, res) => {
  const column = String(req.body.column || '');
  if (!players.licenseCols().some(([c]) => c === column)) return res.status(400).json({ ok: false, error: 'Geçersiz lisans kolonu.' });
  const row = await players.get(req.params.pid);
  if (!row) return res.status(404).json({ ok: false, error: 'Oyuncu bulunamadı.' });
  const value = req.body.value === '1';
  const keys = value ? await players.licenseUnion(column) : [];
  const r = await pending.submit(req, { pid: players.pidOf(row), playerName: row.name, kind: 'license_all', payload: { column, value, keys } });
  res.json(resultMessage(r));
}));

module.exports = router;
