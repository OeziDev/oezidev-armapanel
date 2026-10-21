'use strict';
// Cihaz kimliği (HWID yerine): görev, oyuncunun Arma profiline bir kez rastgele bir kimlik yazar ve her girişte
// "CihazLog" satırıyla gönderir. Steam hesabı değişse de aynı profil aynı kimliği taşır.
// Aynı cihazdan farklı Steam hesabı → alarm; banlı hesabın cihazından giriş → alarm + (ayara göre) at / banla.
const db = require('./db');
const settings = require('./settings');
const rcon = require('./rcon/manager');

const LINE_RE = /^(.*?)\((\d{17})\)\s*-\s*Cihaz\s*-\s*id:([0-9a-f]{32})(.*)$/i;
const alerted = new Map(); // "pid|cid" → son alarm zamanı (banlı cihaz alarmı 6 saatte bir tekrar)

function parse(line, sender) {
  const m = LINE_RE.exec(String(line || '').trim());
  if (!m) return null;
  const pid = /^\d{17}$/.test(sender || '') ? sender : m[2];
  const info = m[4].split(/\s+-\s+/).map((s) => s.trim()).filter(Boolean).join(' · ').slice(0, 120);
  return { pid, name: m[1].trim().slice(0, 64), cid: m[3].toLowerCase(), info, spoof: !!(sender && /^\d{17}$/.test(sender) && sender !== m[2]) };
}

// Oyunun bans tablosunda hâlâ geçerli banı olanlar
async function activeBans(pids) {
  const out = new Map();
  if (!pids.length || !db.hasTable('bans') || !db.hasCol('bans', 'pid')) return out;
  const where = ['pid IN (?)'];
  if (db.hasCol('bans', 'banType')) where.push("banType = 'Ban'");
  const perm = db.hasCol('bans', 'isPerm') ? 'isPerm = 1' : '0';
  if (db.hasCol('bans', 'unbanDate')) where.push(`(${perm} OR unbanDate > NOW())`);
  else if (db.hasCol('bans', 'banDate') && db.hasCol('bans', 'banTime')) where.push(`(${perm} OR banDate + INTERVAL banTime MINUTE > NOW())`);
  const sel = ['pid', db.hasCol('bans', 'reason') ? 'reason' : "'' AS reason", db.hasCol('bans', 'isPerm') ? 'isPerm' : '0 AS isPerm',
    db.hasCol('bans', 'unbanDate') ? 'GREATEST(0, TIMESTAMPDIFF(MINUTE, NOW(), unbanDate)) AS left_min' : '0 AS left_min'];
  for (const r of await db.query(`SELECT ${sel.join(', ')} FROM bans WHERE ${where.join(' AND ')}`, [pids])) {
    if (!out.has(String(r.pid))) out.set(String(r.pid), { reason: r.reason || '', perm: Number(r.isPerm) === 1, left: Number(r.left_min) || 0 });
  }
  return out;
}

// Banlı cihazdan giren yeni hesaba aynı süreyle ban (panel_ban_meta'ya da kaydedilir)
async function autoBan(pid, name, src) {
  const cols = ['pid', 'banType', 'isPerm', 'banTime', 'reason'].filter((c) => db.hasCol('bans', c));
  const minutes = src.perm ? 0 : Math.max(60, src.left);
  const reason = `Ban kaçırma: ${src.name} ile aynı cihaz`.slice(0, 200);
  const vals = { pid, banType: 'Ban', isPerm: src.perm ? 1 : 0, banTime: minutes, reason };
  let sql = `INSERT INTO bans (${cols.map((c) => db.id(c)).join(', ')}`;
  const params = cols.map((c) => vals[c]);
  if (db.hasCol('bans', 'banDate')) sql += ', banDate';
  if (db.hasCol('bans', 'unbanDate')) sql += ', unbanDate';
  sql += `) VALUES (${cols.map(() => '?').join(', ')}`;
  if (db.hasCol('bans', 'banDate')) sql += ', NOW()';
  if (db.hasCol('bans', 'unbanDate')) { sql += ', NOW() + INTERVAL ? MINUTE'; params.push(minutes); }
  const r = await db.query(sql + ')', params);
  await db.query(
    `INSERT INTO panel_ban_meta (ban_id, pid, player_name, ban_type, minutes, reason, evidence, be, staff_steamid, staff_name, ends_at)
     VALUES (?,?,?,?,?,?,'',0,'','Panel (cihaz eşleşmesi)', ${src.perm ? 'NULL' : 'NOW() + INTERVAL ? MINUTE'})`,
    [r.insertId, pid, name, 'Ban', minutes, reason, ...(src.perm ? [] : [minutes])]);
  return minutes;
}

async function kickIfOnline(pid, reason) {
  if (!rcon.isConnected()) return false;
  const p = rcon.findOnline(pid);
  if (!p) return false;
  try { await rcon.kick(p.slot, reason); return true; } catch (_) { return false; }
}

// panel_serverlog'dan gelen CihazLog satırlarını işler, oyun loguna yazılacak olayları döndürür
async function ingest(rows) {
  const events = [];
  if (!db.hasTable('panel_devices')) return events;
  for (const r of rows) {
    const d = parse(r.line, r.sender);
    if (!d) continue;
    const ins = await db.query(
      `INSERT INTO panel_devices (pid, cid, name, info) VALUES (?,?,?,?)
       ON DUPLICATE KEY UPDATE last_at = NOW(), hits = hits + 1, name = VALUES(name), info = VALUES(info)`, [d.pid, d.cid, d.name, d.info]);
    const isNew = ins.affectedRows === 1;
    if (settings.get('device_alarm') === '0') continue;
    const others = await db.query('SELECT pid, name FROM panel_devices WHERE cid = ? AND pid <> ? ORDER BY last_at DESC LIMIT 20', [d.cid, d.pid]);
    if (!others.length) continue;
    const bans = await activeBans(others.map((o) => String(o.pid)));
    const banned = others.filter((o) => bans.has(String(o.pid)));
    const key = `${d.pid}|${d.cid}`;
    const last = alerted.get(key) || 0;
    if (!isNew && !(banned.length && Date.now() - last > 6 * 3600 * 1000)) continue;
    alerted.set(key, Date.now());
    const list = others.slice(0, 5).map((o) => `${o.name || '?'} (${o.pid})${bans.has(String(o.pid)) ? ' [BANLI]' : ''}`).join(', ');
    const e = {
      cat: 'oturum', action: 'device', pid: d.pid, name: d.name, tpid: String((banned[0] || others[0]).pid), tname: (banned[0] || others[0]).name || '', flag: 1,
      text: `${banned.length ? 'BANLI hesabın cihazından giriş' : 'Aynı cihazdan farklı Steam hesabı'}: ${list}`,
      data: { cid: d.cid, info: d.info, _r: banned.length ? 'Ban kaçırma şüphesi (aynı cihaz)' : 'Aynı cihaz, farklı Steam hesabı' },
    };
    if (banned.length) {
      const b = bans.get(String(banned[0].pid));
      const action = settings.get('device_ban_action') || 'alarm';
      const already = (await activeBans([d.pid])).has(d.pid);
      if (action === 'ban' && !already) {
        try {
          const min = await autoBan(d.pid, d.name, { ...b, name: banned[0].name || banned[0].pid });
          e.text += ` → otomatik ban (${min ? min + ' dk' : 'kalıcı'})`;
        } catch (err) { e.text += ` → otomatik ban başarısız: ${err.message}`; }
      }
      if (action === 'ban' || action === 'kick') {
        if (await kickIfOnline(d.pid, `Banli hesabin cihazi: ${banned[0].name || ''}`.slice(0, 100))) e.text += ' → sunucudan atıldı';
      }
    }
    if (d.spoof) e.data._r += ' · satırı başka oyuncu gönderdi';
    events.push(e);
  }
  return events;
}

// Oyuncu sayfası: cihazları ve aynı cihazdaki diğer hesaplar
async function forPlayer(pid) {
  if (!db.hasTable('panel_devices')) return [];
  const mine = await db.query('SELECT cid, info, first_at, last_at, hits FROM panel_devices WHERE pid = ? ORDER BY last_at DESC LIMIT 10', [pid]);
  if (!mine.length) return [];
  const others = await db.query('SELECT cid, pid, name, last_at FROM panel_devices WHERE cid IN (?) AND pid <> ? ORDER BY last_at DESC', [mine.map((m) => m.cid), pid]);
  const bans = await activeBans([...new Set(others.map((o) => String(o.pid)))]);
  return mine.map((m) => ({ ...m, others: others.filter((o) => o.cid === m.cid).map((o) => ({ ...o, banned: bans.has(String(o.pid)) })) }));
}

module.exports = { ingest, forPlayer, activeBans, parse };
