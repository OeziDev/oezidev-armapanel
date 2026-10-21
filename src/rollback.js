'use strict';
// Oyuncu geri alma: oyuncunun para, envanter, lisans, seviye ve araçlarının sürümlerini saklar,
// istenen tarihteki haline geri döndürür. Oyuncu değişmediyse yeni sürüm yazılmaz (yer kaplamaz).
const crypto = require('crypto');
const zlib = require('zlib');
const db = require('./db');
const settings = require('./settings');
const arma = require('./arma');

const PARTS = {
  money: { label: 'Para (nakit + banka)', cols: ['cash', 'bankacc'] },
  gear: { label: 'Envanter', cols: ['civ_gear', 'cop_gear', 'med_gear'] },
  licenses: { label: 'Lisanslar', cols: ['civ_licenses', 'cop_licenses', 'med_licenses'] },
  levels: { label: 'Polis / medic / admin / donator seviyesi', cols: ['coplevel', 'mediclevel', 'adminlevel', 'donatorlvl', 'donorlevel', 'donatorlevel'] },
  vehicles: { label: 'Araçlar (silinenler geri gelir, imha olanlar onarılır)', cols: [] },
};

function playerCols() {
  const all = ['name'];
  for (const p of Object.values(PARTS)) for (const c of p.cols) if (db.hasCol('players', c)) all.push(c);
  return [...new Set(all)];
}

const pack = (obj) => zlib.gzipSync(Buffer.from(JSON.stringify(obj)));
const unpack = (buf) => JSON.parse(zlib.gunzipSync(buf).toString('utf8'));

let running = false;
// Bütün oyuncuların o anki halini kaydeder (sadece değişenler için yeni sürüm)
async function snapshot() {
  if (running) return { ok: false, error: 'Yedek zaten alınıyor.' };
  if (!db.hasTable('players')) return { ok: false, error: 'players tablosu yok.' };
  running = true;
  const t0 = Date.now();
  try {
    const pidc = db.id(db.pidCol());
    const cols = playerCols();
    const last = new Map((await db.query(
      'SELECT h.pid, h.hash FROM panel_player_history h JOIN (SELECT pid, MAX(id) AS id FROM panel_player_history GROUP BY pid) x ON x.id = h.id'
    )).map((r) => [r.pid, r.hash]));
    const hasVeh = db.hasTable('vehicles') && db.hasCol('vehicles', 'pid');
    let lastPid = '';
    let saved = 0;
    let total = 0;
    for (;;) {
      const rows = await db.query(`SELECT CAST(${pidc} AS CHAR) AS __pid, ${cols.map((c) => db.id(c)).join(', ')} FROM players WHERE CAST(${pidc} AS CHAR) > ? ORDER BY CAST(${pidc} AS CHAR) LIMIT 500`, [lastPid]);
      if (!rows.length) break;
      lastPid = rows[rows.length - 1].__pid;
      total += rows.length;
      const pids = rows.map((r) => r.__pid);
      const veh = new Map();
      if (hasVeh) {
        for (const v of await db.query('SELECT * FROM vehicles WHERE pid IN (?) ORDER BY id', [pids])) {
          if (!veh.has(String(v.pid))) veh.set(String(v.pid), []);
          veh.get(String(v.pid)).push(v);
        }
      }
      const ins = [];
      for (const r of rows) {
        const pid = r.__pid;
        delete r.__pid;
        const obj = { player: r, vehicles: veh.get(pid) || [] };
        const json = JSON.stringify(obj);
        const hash = crypto.createHash('md5').update(json).digest('hex');
        if (last.get(pid) === hash) continue;
        ins.push([pid, hash, zlib.gzipSync(Buffer.from(json))]);
      }
      for (let i = 0; i < ins.length; i += 100) {
        await db.query('INSERT INTO panel_player_history (pid, hash, data) VALUES ?', [ins.slice(i, i + 100)]);
      }
      saved += ins.length;
    }
    // Eski sürümleri temizle (her oyuncunun en son sürümü her zaman kalır)
    const days = Math.max(1, settings.int('snapshot_days', 14));
    await db.query(
      `DELETE h FROM panel_player_history h JOIN (SELECT pid, MAX(id) AS id FROM panel_player_history GROUP BY pid) x ON x.pid = h.pid
       WHERE h.taken_at < NOW() - INTERVAL ? DAY AND h.id <> x.id`, [days]);
    return { ok: true, total, saved, ms: Date.now() - t0 };
  } finally {
    running = false;
  }
}

async function versions(pid) {
  return db.query('SELECT id, taken_at, LENGTH(data) AS size FROM panel_player_history WHERE pid = ? ORDER BY id DESC LIMIT 60', [String(pid)]);
}

async function load(id, pid) {
  const row = await db.one('SELECT id, pid, taken_at, data FROM panel_player_history WHERE id = ? AND pid = ?', [id, String(pid)]);
  if (!row) return null;
  return { id: row.id, taken_at: row.taken_at, ...unpack(row.data) };
}

// Şimdiki hal ile sürüm arasındaki farkı insan diliyle özetler
async function preview(pid, id) {
  const v = await load(id, pid);
  if (!v) return null;
  const pidc = db.id(db.pidCol());
  const cur = await db.one(`SELECT * FROM players WHERE ${pidc} = ?`, [String(pid)]);
  const out = [];
  const money = (n) => Number(n || 0).toLocaleString('tr-TR') + ' ' + settings.get('currency');
  if (cur) {
    if (db.hasCol('players', 'cash')) out.push({ part: 'money', text: `Nakit ${money(cur.cash)} → ${money(v.player.cash)} · Banka ${money(cur.bankacc)} → ${money(v.player.bankacc)}`, changed: Number(cur.cash) !== Number(v.player.cash) || Number(cur.bankacc) !== Number(v.player.bankacc) });
    const gearCount = (s) => arma.gearItems(s).reduce((a, x) => a + x.count, 0);
    const gc = PARTS.gear.cols.filter((c) => c in v.player);
    out.push({ part: 'gear', text: gc.map((c) => `${c.replace('_gear', '')}: ${gearCount(cur[c])} → ${gearCount(v.player[c])} eşya`).join(' · '), changed: gc.some((c) => String(cur[c]) !== String(v.player[c])) });
    const lc = PARTS.licenses.cols.filter((c) => c in v.player);
    const on = (s) => arma.parseLicenses(s).filter((l) => l.value).length;
    out.push({ part: 'licenses', text: lc.map((c) => `${c.replace('_licenses', '')}: ${on(cur[c])} → ${on(v.player[c])} lisans`).join(' · '), changed: lc.some((c) => String(cur[c]) !== String(v.player[c])) });
    const vc = PARTS.levels.cols.filter((c) => c in v.player);
    out.push({ part: 'levels', text: vc.map((c) => `${c}: ${cur[c]} → ${v.player[c]}`).join(' · '), changed: vc.some((c) => String(cur[c]) !== String(v.player[c])) });
  }
  if (db.hasTable('vehicles')) {
    const now = new Map((await db.query('SELECT id, alive, classname FROM vehicles WHERE pid = ?', [String(pid)])).map((x) => [Number(x.id), x]));
    const missing = v.vehicles.filter((x) => !now.has(Number(x.id)));
    const broken = v.vehicles.filter((x) => now.has(Number(x.id)) && 'alive' in x && Number(x.alive) === 1 && Number(now.get(Number(x.id)).alive) === 0);
    out.push({ part: 'vehicles', text: `${missing.length} araç geri eklenir${missing.length ? ' (' + missing.slice(0, 5).map((x) => x.classname).join(', ') + ')' : ''}, ${broken.length} araç onarılır`, changed: missing.length + broken.length > 0 });
  }
  return { version: { id: v.id, taken_at: v.taken_at }, parts: out };
}

// pending.applyNow'dan çağrılır
async function apply(pid, payload) {
  const v = await load(parseInt(payload.hid, 10), pid);
  if (!v) throw new Error('Geri alma sürümü bulunamadı (silinmiş olabilir).');
  const parts = (Array.isArray(payload.parts) ? payload.parts : []).filter((p) => PARTS[p]);
  if (!parts.length) throw new Error('Geri alınacak bölüm seçilmedi.');
  const pidc = db.id(db.pidCol());
  const sets = [];
  const vals = [];
  for (const part of parts) {
    for (const c of PARTS[part].cols) {
      if (!(c in v.player) || !db.hasCol('players', c)) continue;
      sets.push(`${db.id(c)} = ?`);
      const val = v.player[c];
      vals.push(part === 'levels' ? String(val) : val); // enum seviyeler metin olarak yazılmalı
    }
  }
  if (sets.length) {
    const r = await db.query(`UPDATE players SET ${sets.join(', ')} WHERE ${pidc} = ?`, [...vals, String(pid)]);
    if (!r.affectedRows) throw new Error('Oyuncu bulunamadı.');
  }
  if (parts.includes('vehicles') && db.hasTable('vehicles')) {
    const now = new Map((await db.query('SELECT id, alive FROM vehicles WHERE pid = ?', [String(pid)])).map((x) => [Number(x.id), x]));
    const taken = async (id) => !!(await db.one('SELECT id FROM vehicles WHERE id = ?', [id]));
    for (const veh of v.vehicles) {
      const id = Number(veh.id);
      if (now.has(id)) {
        if ('alive' in veh && Number(veh.alive) === 1 && Number(now.get(id).alive) === 0) await db.query('UPDATE vehicles SET alive = 1 WHERE id = ?', [id]);
        continue;
      }
      const row = {};
      for (const [k, val] of Object.entries(veh)) if (db.hasCol('vehicles', k) && k !== 'insert_time') row[k] = val;
      row.pid = String(pid);
      if ('active' in row) row.active = 0;
      if ('alive' in row) row.alive = 1;
      if (await taken(id)) delete row.id;
      const keys = Object.keys(row);
      await db.query(`INSERT INTO vehicles (${keys.map((k) => db.id(k)).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, keys.map((k) => row[k]));
    }
  }
}

function describe(payload) {
  return `Geri alındı (${String(payload.when || '').slice(0, 16)}): ${(payload.parts || []).map((p) => (PARTS[p] ? PARTS[p].label.split(' (')[0] : p)).join(', ')}`;
}

module.exports = { PARTS, snapshot, versions, load, preview, apply, describe, pack, unpack };
