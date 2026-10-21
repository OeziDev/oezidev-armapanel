'use strict';
// Oyun logu deposu: olay ekleme, alarm sayacı, Discord bildirimi, eski kayıtların temizliği, ekonomi örnekleri.
const db = require('./db');
const settings = require('./settings');

const CATS = settings.GAMELOG_CATS;
const CAT_STYLE = {
  para: 'b-green', arac: 'b-blue', ev: 'b-orange', lisans: 'b-gold', cete: 'b-purple',
  suc: 'b-red', ekipman: 'b-muted', oturum: 'b-blue', chat: 'b-muted', borsa: 'b-gold',
  ticaret: 'b-green', esya: 'b-orange', olum: 'b-red', hile: 'b-red', admin: 'b-purple', polis: 'b-blue',
};
// Kategoriyi görmek için gereken yetki (yazmayanlar gamelog.view ister)
const CAT_PERM = { para: 'gamelog.money', chat: 'gamelog.chat' };

function catPerm(cat) { return CAT_PERM[cat] || 'gamelog.view'; }
function allowedCats(can) { return Object.keys(CATS).filter((c) => can(catPerm(c))); }

// ── Biçim ──
function money(n) { return Number(n || 0).toLocaleString('tr-TR') + ' ' + settings.get('currency'); }
function signed(n) { const v = Number(n || 0); return (v > 0 ? '+' : v < 0 ? '−' : '') + money(Math.abs(v)); }

// Veritabanı saatinden (dateStrings: "YYYY-MM-DD HH:MM:SS") ms kadar geri; saat dilimine dokunmadan
function dbShift(dbNow, ms) {
  const t = Date.parse(String(dbNow).replace(' ', 'T') + 'Z');
  if (!Number.isFinite(t)) return dbNow;
  return new Date(t - ms).toISOString().slice(0, 19).replace('T', ' ');
}

// ── Ekleme ──
let alarmCount = 0;
async function add(events) {
  if (!events || !events.length) return 0;
  // Zaman veritabanının saatine göre yazılır (panel ile MySQL farklı saat dilimindeyse de doğru).
  // e.ago: olay kaç ms önce oldu (ör. oturumun başladığı an)
  const now = events.some((e) => !e.at) ? await db.scalar('SELECT NOW()') : null;
  const rows = events.map((e) => [
    e.at || (e.ago > 0 ? dbShift(now, e.ago) : now),
    String(e.cat).slice(0, 12), String(e.action || '').slice(0, 24),
    String(e.pid || '').slice(0, 32), String(e.name || '').slice(0, 64),
    String(e.tpid || '').slice(0, 32), String(e.tname || '').slice(0, 64),
    e.amount === undefined || e.amount === null || !Number.isFinite(Number(e.amount)) ? null : Math.round(Number(e.amount)),
    String(e.text || '').slice(0, 600),
    e.data ? JSON.stringify(e.data).slice(0, 60000) : null,
    e.flag ? 1 : 0, String(e.by || '').slice(0, 64),
    ...flowCols(e),
  ]);
  for (let i = 0; i < rows.length; i += 200) {
    await db.query('INSERT INTO panel_gamelog (created_at, cat, action, pid, name, tpid, tname, amount, text, data, flag, by_panel, dir, src, mirror, msrc) VALUES ?', [rows.slice(i, i + 200)]);
  }
  const flagged = events.filter((e) => e.flag);
  if (flagged.length) {
    await refreshAlarmCount();
    notify(flagged);
  }
  return rows.length;
}

// Para akışı sütunları: sunucu logundan gelen yön/kaynak; panelden yapılan para değişikliği de bir kaynaktır
function flowCols(e) {
  let dir = Number(e.dir) || 0;
  let src = e.src || '';
  const amt = Number(e.amount) || 0;
  if (!src && e.by && e.cat === 'para' && ['money', 'atm'].includes(e.action) && amt) { dir = Math.sign(amt); src = dir > 0 ? 'Panelden verildi' : 'Panelden alındı'; }
  return [dir > 0 ? 1 : dir < 0 ? -1 : 0, String(src).slice(0, 64), e.mirror ? 1 : 0, String(e.msrc || '').slice(0, 64)];
}

async function refreshAlarmCount() {
  try {
    alarmCount = Number(await db.scalar('SELECT COUNT(*) FROM panel_gamelog WHERE flag = 1 AND created_at > NOW() - INTERVAL 1 DAY')) || 0;
  } catch (_) { /* yok */ }
  return alarmCount;
}
function getAlarmCount() { return alarmCount; }

// ── Discord ──
const WEBHOOK_RE = /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
let queue = [];
let flushTimer = null;
let lastDiscordError = '';

function notify(events) {
  if (!settings.get('discord_webhook') || !settings.bool('discord_alarms')) return;
  for (const e of events) {
    const who = e.name ? `**${clean(e.name)}**` : '';
    const to = e.tname ? ` → **${clean(e.tname)}**` : '';
    const reason = e.data && e.data._r ? ` _(${clean(e.data._r)})_` : '';
    queue.push(`🚨 [${CATS[e.cat] || e.cat}] ${who}${to}: ${clean(e.text)}${reason}`);
  }
  if (queue.length > 60) queue = queue.slice(-60);
  if (!flushTimer) flushTimer = setTimeout(flush, 3000);
}

function clean(s) { return String(s || '').replace(/[@`]/g, '').slice(0, 300); }

async function flush() {
  flushTimer = null;
  if (!queue.length) return;
  const lines = queue.splice(0, 15);
  const r = await post(settings.get('discord_webhook'), lines.join('\n'));
  lastDiscordError = r.ok ? '' : r.error;
  if (queue.length) flushTimer = setTimeout(flush, 3000);
}

async function post(url, content) {
  if (!WEBHOOK_RE.test(String(url || ''))) return { ok: false, error: 'Geçersiz Discord webhook adresi.' };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: (settings.get('panel_name') + ' Panel').slice(0, 80), content: content.slice(0, 1950), allowed_mentions: { parse: [] } }),
      signal: ctrl.signal,
    });
    if (!res.ok) return { ok: false, error: 'Discord cevabı: HTTP ' + res.status };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'Discord zaman aşımı.' : 'Discord\'a ulaşılamadı: ' + e.message };
  } finally {
    clearTimeout(t);
  }
}

// ── Bakım: eski kayıtları sil, ekonomi örneği al ──
async function cleanup() {
  const days = Math.max(1, settings.int('gamelog_days', 60));
  for (let i = 0; i < 50; i++) {
    const r = await db.query('DELETE FROM panel_gamelog WHERE created_at < NOW() - INTERVAL ? DAY LIMIT 10000', [days]);
    if (r.affectedRows < 10000) break;
  }
  await db.query('DELETE FROM panel_economy WHERE at < NOW() - INTERVAL 400 DAY');
}

async function sampleEconomy(online) {
  if (!db.hasTable('players') || !db.hasCol('players', 'cash') || !db.hasCol('players', 'bankacc')) return;
  const r = await db.one('SELECT COALESCE(SUM(cash),0) AS c, COALESCE(SUM(bankacc),0) AS b, COUNT(*) AS n FROM players');
  let gang = 0;
  if (db.hasTable('gangs') && db.hasCol('gangs', 'bank')) {
    gang = Number(await db.scalar(`SELECT COALESCE(SUM(bank),0) FROM gangs ${db.hasCol('gangs', 'active') ? 'WHERE active = 1' : ''}`)) || 0;
  }
  await db.query('INSERT INTO panel_economy (cash, bank, gang_bank, players, online) VALUES (?,?,?,?,?)',
    [Number(r.c) || 0, Number(r.b) || 0, gang, Number(r.n) || 0, online === null || online === undefined ? null : online]);
}

module.exports = {
  CATS, CAT_STYLE, catPerm, allowedCats, money, signed,
  add, refreshAlarmCount, getAlarmCount, post, WEBHOOK_RE, cleanup, sampleEconomy,
  lastDiscordError: () => lastDiscordError,
};
