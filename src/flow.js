'use strict';
// Para akışı raporları: sunucu log modülünden gelen satırların yön (dir) ve kaynak (src) sütunlarından.
// dir: satır sahibine (pid) para girdi +1 / çıktı -1. mirror=1: karşı taraf (tpid) aynı parayı ters yönde yaşar.
const db = require('./db');

// Ekonomiye yeni para sokmayan iç hareketler (sunucu geneli kaynak tablosunda gösterilmez)
const INTERNAL = ['Çete kasasından çekti', 'Çete kasasına yatırdı', 'Yerden para aldı', 'Banka transferi (alıcı kaydı)', 'ATM'];

function since(days) { return `created_at > NOW() - INTERVAL ${Math.max(1, Math.min(365, parseInt(days, 10) || 7))} DAY`; }

function merge(lists) {
  const m = new Map();
  for (const r of lists.flat()) {
    const k = r.src || '(adsız)';
    const x = m.get(k) || { src: k, n: 0, s: 0 };
    x.n += Number(r.n) || 0;
    x.s += Number(r.s) || 0;
    m.set(k, x);
  }
  return [...m.values()].sort((a, b) => b.s - a.s);
}

// Bir oyuncunun gelir / gider kaynakları, kimden para geldi, kime gitti
async function player(pid, days = 7) {
  if (!db.hasCol('panel_gamelog', 'src')) return null;
  const w = since(days);
  const own = await db.query(`SELECT dir, src, COUNT(*) AS n, SUM(amount) AS s FROM panel_gamelog WHERE pid = ? AND dir <> 0 AND amount IS NOT NULL AND ${w} GROUP BY dir, src`, [pid]);
  const mir = await db.query(`SELECT dir, msrc AS src, COUNT(*) AS n, SUM(amount) AS s FROM panel_gamelog WHERE tpid = ? AND pid <> ? AND mirror = 1 AND dir <> 0 AND amount IS NOT NULL AND ${w} GROUP BY dir, msrc`, [pid, pid]);
  const income = merge([own.filter((r) => r.dir > 0), mir.filter((r) => r.dir < 0)]);
  const expense = merge([own.filter((r) => r.dir < 0), mir.filter((r) => r.dir > 0)]);
  // Kimden para geldi (veren taraf mirror satırının sahibidir)
  const from = await db.query(`SELECT pid, MAX(name) AS name, GROUP_CONCAT(DISTINCT msrc SEPARATOR ', ') AS how, COUNT(*) AS n, SUM(amount) AS s, MAX(created_at) AS last
    FROM panel_gamelog WHERE tpid = ? AND pid <> ? AND mirror = 1 AND dir = -1 AND amount IS NOT NULL AND ${w} GROUP BY pid ORDER BY s DESC LIMIT 10`, [pid, pid]);
  // Kime para gitti: verdiği / ödediği (kendi satırı) + soyulduğu / taksiye ödediği (karşının satırı)
  const toA = await db.query(`SELECT tpid AS pid, MAX(tname) AS name, GROUP_CONCAT(DISTINCT src SEPARATOR ', ') AS how, COUNT(*) AS n, SUM(amount) AS s, MAX(created_at) AS last
    FROM panel_gamelog WHERE pid = ? AND tpid <> '' AND mirror = 1 AND dir = -1 AND amount IS NOT NULL AND ${w} GROUP BY tpid`, [pid]);
  const toB = await db.query(`SELECT pid, MAX(name) AS name, GROUP_CONCAT(DISTINCT msrc SEPARATOR ', ') AS how, COUNT(*) AS n, SUM(amount) AS s, MAX(created_at) AS last
    FROM panel_gamelog WHERE tpid = ? AND pid <> ? AND mirror = 1 AND dir = 1 AND amount IS NOT NULL AND ${w} GROUP BY pid`, [pid, pid]);
  const to = [...toA, ...toB].sort((a, b) => Number(b.s) - Number(a.s)).slice(0, 10);
  // Panelden yapılan para değişiklikleri: kim yaptı
  const panel = await db.query(`SELECT by_panel AS who, COUNT(*) AS n, SUM(amount) AS s FROM panel_gamelog WHERE pid = ? AND src IN ('Panelden verildi', 'Panelden alındı') AND ${w} GROUP BY by_panel ORDER BY ABS(SUM(amount)) DESC LIMIT 10`, [pid]);
  // Parasız iş hareketleri (eşya işleme vb.)
  const work = await db.query(`SELECT src, COUNT(*) AS n FROM panel_gamelog WHERE pid = ? AND dir = 0 AND src LIKE 'Eşya işleme%' AND ${w} GROUP BY src ORDER BY n DESC LIMIT 8`, [pid]);
  const tin = income.reduce((a, r) => a + r.s, 0);
  const tout = expense.reduce((a, r) => a + r.s, 0);
  return { days, income, expense, from, to, panel, work, tin, tout, net: tin - tout, any: own.length + mir.length + work.length > 0 };
}

// Sunucu geneli: paralar nereden geliyor (iş / meslek), nereye gidiyor, adminler kime ne verdi
async function server(days = 7) {
  if (!db.hasCol('panel_gamelog', 'src')) return null;
  const w = since(days);
  const sources = await db.query(`SELECT src, COUNT(*) AS n, COUNT(DISTINCT pid) AS players, SUM(amount) AS s FROM panel_gamelog
    WHERE dir = 1 AND mirror = 0 AND amount IS NOT NULL AND src NOT IN (?) AND ${w} GROUP BY src ORDER BY s DESC LIMIT 25`, [INTERNAL]);
  if (sources.length) {
    const top = await db.query(`SELECT src, pid, MAX(name) AS name, SUM(amount) AS s FROM panel_gamelog
      WHERE dir = 1 AND mirror = 0 AND amount IS NOT NULL AND src IN (?) AND ${w} GROUP BY src, pid`, [sources.map((r) => r.src)]);
    const best = new Map();
    for (const t of top) if (!best.has(t.src) || Number(t.s) > Number(best.get(t.src).s)) best.set(t.src, t);
    for (const r of sources) r.top = best.get(r.src) || null;
  }
  const sinks = await db.query(`SELECT src, COUNT(*) AS n, COUNT(DISTINCT pid) AS players, SUM(amount) AS s FROM panel_gamelog
    WHERE dir = -1 AND mirror = 0 AND amount IS NOT NULL AND src NOT IN (?) AND ${w} GROUP BY src ORDER BY s DESC LIMIT 25`, [INTERNAL]);
  const admins = await db.query(`SELECT pid, MAX(name) AS name, COUNT(*) AS n, COUNT(DISTINCT tpid) AS people, SUM(amount) AS s FROM panel_gamelog
    WHERE src = 'Admin olarak para verdi' AND ${w} GROUP BY pid ORDER BY s DESC LIMIT 15`);
  const panel = await db.query(`SELECT by_panel AS who, COUNT(*) AS n, COUNT(DISTINCT pid) AS people, SUM(amount) AS s FROM panel_gamelog
    WHERE src = 'Panelden verildi' AND ${w} GROUP BY by_panel ORDER BY s DESC LIMIT 15`);
  const pairs = await db.query(`SELECT pid, MAX(name) AS name, tpid, MAX(tname) AS tname, GROUP_CONCAT(DISTINCT src SEPARATOR ', ') AS how, COUNT(*) AS n, SUM(amount) AS s
    FROM panel_gamelog WHERE mirror = 1 AND dir = -1 AND tpid <> '' AND amount IS NOT NULL AND ${w} GROUP BY pid, tpid ORDER BY s DESC LIMIT 15`);
  return { days, sources, sinks, admins, panel, pairs, any: sources.length + sinks.length + pairs.length > 0 };
}

module.exports = { player, server, INTERNAL };
