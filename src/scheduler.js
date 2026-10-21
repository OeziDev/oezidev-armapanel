'use strict';
// Zamanlanmış işler: gece oyuncu sürümleri (rollback) ve veritabanı yedeği, oyun içi duyurular, süresi dolan banlar.
const db = require('./db');
const settings = require('./settings');
const rcon = require('./rcon/manager');
const rollback = require('./rollback');
const backup = require('./backup');

const status = { lastSnapshot: null, lastBackup: null, lastError: null };
let timer = null;
let annTimer = null;
let started = false;

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function runSnapshot(reason) {
  const r = await rollback.snapshot();
  status.lastSnapshot = { at: Date.now(), ...r, reason };
  if (!r.ok) status.lastError = 'Oyuncu yedeği: ' + r.error;
  else console.log(`[zamanlayıcı] oyuncu sürümleri: ${r.saved}/${r.total} değişen oyuncu kaydedildi (${r.ms} ms)`);
  return r;
}

async function runBackup(reason) {
  const r = await backup.create();
  status.lastBackup = { at: Date.now(), ...r, reason };
  if (!r.ok) { status.lastError = 'Veritabanı yedeği: ' + r.error; console.error('[zamanlayıcı] yedek alınamadı:', r.error); }
  else console.log(`[zamanlayıcı] veritabanı yedeği: ${r.name} (${Math.round(r.size / 1024)} KB)`);
  return r;
}

async function tick() {
  if (!db.isReady()) return;
  const hour = new Date().getHours();
  try {
    if (hour === settings.int('snapshot_hour', 5) && settings.get('sched_last_snapshot') !== today()) {
      await settings.set('sched_last_snapshot', today());
      await runSnapshot('gece');
    }
    if (settings.bool('backup_enabled') && hour === settings.int('backup_hour', 5) && settings.get('sched_last_backup') !== today()) {
      await settings.set('sched_last_backup', today());
      await runBackup('gece');
    }
    await expireBans();
  } catch (e) {
    status.lastError = e.message;
    console.error('[zamanlayıcı]', e.message);
  }
}

// Süresi dolan oyun içi banları kaldırır (oyun bunu sadece oyuncu bağlanınca yapıyor)
async function expireBans() {
  if (!db.hasTable('bans') || !db.hasCol('bans', 'unbanDate')) return;
  const permCol = db.hasCol('bans', 'isPerm') ? 'AND isPerm = 0' : '';
  const gone = await db.query(`SELECT id FROM bans WHERE unbanDate < NOW() ${permCol}`);
  if (gone.length) {
    const ids = gone.map((r) => r.id);
    await db.query('DELETE FROM bans WHERE id IN (?)', [ids]);
    await db.query("UPDATE panel_ban_meta SET status='expired', closed_at=NOW() WHERE status='active' AND ban_id IN (?)", [ids]);
  }
  // Oyunun kendisinin sildiği banlar
  await db.query("UPDATE panel_ban_meta m LEFT JOIN bans b ON b.id = m.ban_id SET m.status = IF(m.ends_at IS NOT NULL AND m.ends_at <= NOW(), 'expired', 'lifted'), m.closed_at = NOW() WHERE m.status = 'active' AND m.ban_id IS NOT NULL AND b.id IS NULL");
}

// Zamanlanmış duyurular
async function announce() {
  if (!db.isReady() || !rcon.isConnected()) return;
  try {
    const now = Date.now();
    const rows = await db.query('SELECT id, text, interval_min, last_sent FROM panel_announcements WHERE enabled = 1');
    for (const a of rows) {
      if (now - Number(a.last_sent) < Math.max(1, a.interval_min) * 60000) continue;
      await db.query('UPDATE panel_announcements SET last_sent = ? WHERE id = ?', [now, a.id]);
      await rcon.say(-1, a.text).catch(() => {});
      rcon.logPanel('[Duyuru] ' + a.text);
    }
  } catch (e) {
    console.error('[duyuru]', e.message);
  }
}

function start() {
  if (started) return;
  started = true;
  timer = setInterval(tick, 60 * 1000);
  annTimer = setInterval(announce, 30 * 1000);
  // Hiç oyuncu sürümü yoksa ilk sürümü hemen al (geri alma için başlangıç noktası)
  setTimeout(async () => {
    try {
      if (db.isReady() && db.hasTable('players') && !(await db.one('SELECT id FROM panel_player_history LIMIT 1'))) await runSnapshot('ilk kurulum');
    } catch (e) { console.error('[zamanlayıcı] ilk sürüm:', e.message); }
    tick();
  }, 20 * 1000);
}

function stop() { clearInterval(timer); clearInterval(annTimer); }

module.exports = { start, stop, status, runSnapshot, runBackup, expireBans };
