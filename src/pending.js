'use strict';
// Online oyuncu koruması.
// Altis Life, online oyuncunun parasını/lisanslarını senkronda veritabanına geri yazar; yani oyuncu
// oyundayken yapılan değişiklik kaybolur. Bu yüzden bu tür değişiklikler oyuncu çıkana kadar
// sıraya alınır ve oyuncu çıktıktan birkaç dakika sonra otomatik uygulanır.
const db = require('./db');
const settings = require('./settings');
const rcon = require('./rcon/manager');
const players = require('./players');
const arma = require('./arma');
const audit = require('./audit');
const { userError } = require('./middleware');

const GEAR_TR = { civ_gear: 'sivil', cop_gear: 'polis', med_gear: 'medic' };
const GEAR_COLS = Object.keys(GEAR_TR);
const STATUS_TR = { online: 'oyuncu online', leaving: 'oyuncu az önce çıktı, sunucunun kaydı bekleniyor', unknown: 'RCON bağlantısı yok' };

function describe(kind, payload) {
  const cur = settings.get('currency');
  const fmt = (n) => Number(n).toLocaleString('tr-TR');
  const f = players.fields();
  if (kind === 'set') {
    const field = f[payload.field];
    const label = field ? field.label : payload.field;
    if (field && field.type === 'money') return `${label} = ${fmt(payload.value)}${cur}`;
    if (field && field.type === 'bool') return `${label}: ${payload.value ? 'evet' : 'hayır'}`;
    return `${label} = ${payload.value}`;
  }
  if (kind === 'add') {
    const label = payload.field === 'cash' ? 'Nakit' : 'Banka';
    return `${label} ${payload.amount >= 0 ? '+' : ''}${fmt(payload.amount)}${cur}`;
  }
  if (kind === 'license') return `${arma.licenseLabel(payload.key)} lisansı ${payload.value ? 'verildi' : 'alındı'}`;
  if (kind === 'gear_remove') return `Envanterden silindi (${GEAR_TR[payload.column] || payload.column}): ${payload.item}${payload.count > 0 ? ' ×' + payload.count : ' (hepsi)'}`;
  if (kind === 'rollback') return require('./rollback').describe(payload);
  if (kind === 'gear_add') return `Envantere eklendi (${GEAR_TR[payload.column] || payload.column}): ${payload.item} ×${payload.count}`;
  if (kind === 'container_item') return `Ev deposundan silindi (#${payload.id}): ${payload.item}${payload.count > 0 ? ' ×' + payload.count : ' (hepsi)'}`;
  if (kind === 'container_clear') return `Ev deposu boşaltıldı (#${payload.id})`;
  if (kind === 'gear_clear') return `Envanter temizlendi (${GEAR_TR[payload.column] || payload.column})`;
  if (kind === 'license_all') return `${payload.column.replace('_licenses', '')} lisanslarının hepsi ${payload.value ? 'verildi' : 'sıfırlandı'}`;
  return kind;
}

function needsOffline(kind, payload) {
  if (kind === 'add' || kind === 'license' || kind === 'license_all' || kind === 'gear_remove' || kind === 'gear_clear' || kind === 'gear_add' || kind === 'rollback' || kind === 'container_item' || kind === 'container_clear') return true;
  if (kind === 'set') {
    const field = players.fields()[payload.field];
    return !!(field && field.offline);
  }
  return false;
}

async function applyNow(kind, pid, payload) {
  const pidc = db.id(db.pidCol());
  if (kind === 'set') {
    const field = players.fields()[payload.field];
    if (!field) throw new Error('Bu alan bu sunucuda yok.');
    const value = players.normalize(field, payload.value);
    const r = await db.query(`UPDATE players SET ${db.id(field.col)} = ? WHERE ${pidc} = ?`, [value, pid]);
    if (!r.affectedRows) throw new Error('Oyuncu bulunamadı.');
    return;
  }
  if (kind === 'add') {
    const col = payload.field === 'cash' ? 'cash' : 'bankacc';
    const amount = parseInt(payload.amount, 10);
    if (!Number.isInteger(amount)) throw new Error('Geçersiz tutar.');
    const max = players.moneyMax(col);
    const c = db.id(col);
    const r = await db.query(`UPDATE players SET ${c} = LEAST(GREATEST(${c} + ?, 0), ?) WHERE ${pidc} = ?`, [amount, max, pid]);
    if (!r.affectedRows) throw new Error('Oyuncu bulunamadı.');
    return;
  }
  if (kind === 'license' || kind === 'license_all') {
    const col = payload.column;
    if (!players.licenseCols().some(([c]) => c === col)) throw new Error('Geçersiz lisans kolonu.');
    const row = await db.one(`SELECT ${db.id(col)} AS v FROM players WHERE ${pidc} = ?`, [pid]);
    if (!row) throw new Error('Oyuncu bulunamadı.');
    const raw = String(row.v || '').trim();
    if (raw && !['"[]"', '[]'].includes(raw) && arma.safeParse(raw, null) === null) {
      throw new Error('Lisans verisi okunamadı (beklenmeyen format) — veriyi korumak için değişiklik yapılmadı.');
    }
    const list = arma.parseLicenses(row.v);
    if (kind === 'license') {
      if (!/^license_[A-Za-z0-9_]+$/.test(payload.key)) throw new Error('Geçersiz lisans.');
      const hit = list.find((l) => l.key === payload.key);
      if (hit) hit.value = !!payload.value;
      else list.push({ key: payload.key, value: !!payload.value });
    } else {
      const keys = Array.isArray(payload.keys) ? payload.keys.filter((k) => /^license_[A-Za-z0-9_]+$/.test(k)) : [];
      for (const k of keys) if (!list.some((l) => l.key === k)) list.push({ key: k, value: false });
      for (const l of list) l.value = !!payload.value;
    }
    await db.query(`UPDATE players SET ${db.id(col)} = ? WHERE ${pidc} = ?`, [arma.buildLicenses(row.v, list), pid]);
    return;
  }
  if (kind === 'rollback') { await require('./rollback').apply(pid, payload); return; }
  if (kind === 'container_item' || kind === 'container_clear') {
    const c = await db.one('SELECT id, pid, inventory, gear FROM containers WHERE id = ?', [parseInt(payload.id, 10)]);
    if (!c || String(c.pid) !== String(pid)) throw new Error('Ev deposu bulunamadı.');
    if (kind === 'container_clear') {
      await db.query('UPDATE containers SET inventory = ?, gear = ? WHERE id = ?', [arma.formatLike(c.inventory, [[], 0]), arma.formatLike(c.gear, [[[], []], [[], []], [[], []], [[], []]]), c.id]);
      return;
    }
    const item = String(payload.item);
    let count = parseInt(payload.count, 10) || 0;
    let inv = c.inventory;
    let gear = c.gear;
    let removed = 0;
    try { const r = arma.removeGearItem(inv, item, count); inv = r.value; removed = r.removed; } catch (_) { /* sanal eşyalarda yok */ }
    if (count === 0 || removed < count) {
      try { const r = arma.removeGearItem(gear, item, count === 0 ? 0 : count - removed); gear = r.value; removed += r.removed; } catch (_) { /* fiziksel eşyalarda yok */ }
    }
    if (!removed) throw new Error('Bu eşya depoda bulunamadı.');
    await db.query('UPDATE containers SET inventory = ?, gear = ? WHERE id = ?', [inv, gear, c.id]);
    return;
  }
  if (kind === 'gear_add') {
    const col = payload.column;
    if (!GEAR_COLS.includes(col) || !db.hasCol('players', col)) throw new Error('Geçersiz envanter kolonu.');
    const row = await db.one(`SELECT ${db.id(col)} AS v FROM players WHERE ${pidc} = ?`, [pid]);
    if (!row) throw new Error('Oyuncu bulunamadı.');
    await db.query(`UPDATE players SET ${db.id(col)} = ? WHERE ${pidc} = ?`, [arma.addGearItem(row.v, String(payload.item), parseInt(payload.count, 10) || 1, payload.target).value, pid]);
    return;
  }
  if (kind === 'gear_remove' || kind === 'gear_clear') {
    const col = payload.column;
    if (!GEAR_COLS.includes(col) || !db.hasCol('players', col)) throw new Error('Geçersiz envanter kolonu.');
    const row = await db.one(`SELECT ${db.id(col)} AS v FROM players WHERE ${pidc} = ?`, [pid]);
    if (!row) throw new Error('Oyuncu bulunamadı.');
    const value = kind === 'gear_clear' ? arma.formatLike(row.v, []) : arma.removeGearItem(row.v, String(payload.item), parseInt(payload.count, 10) || 0).value;
    await db.query(`UPDATE players SET ${db.id(col)} = ? WHERE ${pidc} = ?`, [value, pid]);
    return;
  }
  throw new Error('Bilinmeyen işlem: ' + kind);
}

async function markReimbursement(payload, status) {
  if (!payload || !payload.reimbursementId) return;
  if (status === 'paid') await db.query("UPDATE panel_reimbursements SET status='paid', paid_at=NOW() WHERE id=?", [payload.reimbursementId]);
  else await db.query('UPDATE panel_reimbursements SET status=? WHERE id=?', [status, payload.reimbursementId]);
}

// Değişikliği ya hemen uygular ya da sıraya alır. Dönüş: { applied, queued, id, reason }
async function submit(req, { pid, playerName, kind, payload }) {
  const summary = describe(kind, payload);
  const mode = settings.get('online_mode');
  const status = rcon.playerStatus(pid);
  const mustWait = needsOffline(kind, payload) && mode !== 'off' && settings.rconConfigured() && status !== 'offline';

  if (!mustWait) {
    await applyNow(kind, pid, payload);
    await markReimbursement(payload, 'paid');
    await audit.log(req, kind.startsWith('license') ? 'player.license' : (kind.startsWith('gear') ? 'player.gear' : (kind === 'rollback' ? 'player.rollback' : (kind.startsWith('container') ? 'house.update' : 'player.update'))), { target: pid, targetName: playerName, details: summary });
    return { applied: true, summary, note: !needsOffline(kind, payload) && status === 'online' ? 'Oyuncu online — değişiklik bir sonraki girişinde geçerli olur.' : '' };
  }
  if (mode === 'block') {
    throw userError(`Bu değişiklik şu an yapılamaz (${STATUS_TR[status] || status}). Oyuncu oyundan çıktıktan ${settings.int('offline_wait', 2)} dk sonra tekrar deneyin.`);
  }
  const me = req && req.staff;
  const r = await db.query(
    'INSERT INTO panel_pending (pid, player_name, kind, payload, summary, staff_steamid, staff_name) VALUES (?,?,?,?,?,?,?)',
    [pid, String(playerName || '').slice(0, 64), kind, JSON.stringify(payload), summary.slice(0, 255), me ? me.steamid : '', me ? me.name : '']
  );
  await audit.log(req, 'player.queue', { target: pid, targetName: playerName, details: summary + ' — sıraya alındı (' + (STATUS_TR[status] || status) + ')' });
  return { queued: true, id: r.insertId, summary, reason: STATUS_TR[status] || status };
}

async function runRow(row, req, forced) {
  // Satırı atomik olarak sahiplen: aynı anda iki işlem (otomatik + "zorla") aynı satırı uygulayamaz.
  const claim = await db.query("UPDATE panel_pending SET status='running' WHERE id=? AND status='pending'", [row.id]);
  if (!claim.affectedRows) return null;
  let payload = {};
  try { payload = JSON.parse(row.payload); } catch (_) { payload = {}; }
  try {
    await applyNow(row.kind, row.pid, payload);
    await db.query("UPDATE panel_pending SET status='done', result=?, done_at=NOW() WHERE id=?", [forced ? 'Elle zorla uygulandı' : 'Oyuncu çevrimdışı olunca uygulandı', row.id]);
    await markReimbursement(payload, 'paid');
    await audit.log(req || null, 'pending.apply', { target: row.pid, targetName: row.player_name, details: row.summary + (forced ? ' (zorla)' : ' (otomatik, sıra #' + row.id + ')') });
    return true;
  } catch (e) {
    await db.query("UPDATE panel_pending SET status='failed', result=?, done_at=NOW() WHERE id=?", [String(e.message).slice(0, 255), row.id]);
    await markReimbursement(payload, 'cancelled');
    return false;
  }
}

let running = false;
async function processQueue() {
  if (running || !db.isReady()) return;
  running = true;
  try {
    const rows = await db.query("SELECT * FROM panel_pending WHERE status='pending' ORDER BY id ASC LIMIT 200");
    for (const row of rows) {
      const st = rcon.playerStatus(row.pid);
      const free = settings.get('online_mode') === 'off' || !settings.rconConfigured() || st === 'offline';
      if (free) await runRow(row, null, false);
    }
  } catch (e) {
    console.error('[sıra] hata:', e.message);
  } finally {
    running = false;
  }
}

async function force(req, id) {
  const row = await db.one("SELECT * FROM panel_pending WHERE id=? AND status='pending'", [id]);
  if (!row) throw userError('Bekleyen işlem bulunamadı.', 404);
  const ok = await runRow(row, req, true);
  if (ok === null) throw userError('Bu işlem az önce başka bir işlem tarafından uygulandı ya da iptal edildi.', 409);
  if (!ok) throw userError('Uygulanamadı — sonuç Geçmiş sekmesinde.', 409);
}

async function cancel(req, id) {
  const row = await db.one("SELECT * FROM panel_pending WHERE id=? AND status='pending'", [id]);
  if (!row) throw userError('Bekleyen işlem bulunamadı.', 404);
  const r = await db.query("UPDATE panel_pending SET status='cancelled', result='İptal edildi', done_at=NOW() WHERE id=? AND status='pending'", [id]);
  if (!r.affectedRows) throw userError('Bu işlem az önce uygulandı ya da iptal edildi.', 409);
  let payload = {};
  try { payload = JSON.parse(row.payload); } catch (_) { /* yok */ }
  await markReimbursement(payload, 'cancelled');
  await audit.log(req, 'pending.cancel', { target: row.pid, targetName: row.player_name, details: row.summary });
}

function waitingReason(pid) {
  const st = rcon.playerStatus(pid);
  return STATUS_TR[st] || (st === 'offline' ? 'birazdan uygulanacak' : st);
}

let timer = null;
function start() {
  clearInterval(timer);
  // Panel bir işlem sırasında kapandıysa yarım kalan satırları tekrar sıraya koy
  setTimeout(() => { if (db.isReady()) db.query("UPDATE panel_pending SET status='pending' WHERE status='running'").catch(() => {}); }, 3000);
  timer = setInterval(processQueue, 20000);
  rcon.on('players', () => setTimeout(processQueue, 500));
}

module.exports = { submit, processQueue, force, cancel, start, describe, waitingReason, needsOffline };
