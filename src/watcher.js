'use strict';
// Değişiklik izleyici: oyun tablolarını belirli aralıklarla bir önceki halleriyle karşılaştırır,
// farkları "oyun logu" olarak yazar. Ayrıca RCON'dan giriş/çıkış, chat ve BattlEye kick kayıtlarını alır.
//
// Nasıl çalışır: Her taramada önce her satırın MD5 özeti alınır (hafif). Sadece özeti değişen satırlar
// tam okunur ve panel_watch_rows'taki eski haliyle karşılaştırılır. Böylece binlerce oyunculu
// veritabanında bile tarama birkaç milisaniye sürer. Aynı veritabanını kullanan iki panel aynı anda
// tarama yapamaz (MySQL GET_LOCK).
const crypto = require('crypto');
const db = require('./db');
const settings = require('./settings');
const arma = require('./arma');
const items = require('./items');
const touch = require('./touch');
const gamelog = require('./gamelog');
const rcon = require('./rcon/manager');
const serverlog = require('./serverlog');
const devices = require('./devices');

const SIG_KEY = '#base';
const { money, signed } = gamelog;
const N = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const has = (r, c) => r && Object.prototype.hasOwnProperty.call(r, c);
const present = (table, list) => list.filter((c) => c && db.hasCol(table, c));

// ── Eşya torbası: envanter dizilerindeki eşyaları adet adet sayar ──
function bag(str) {
  const m = new Map();
  const v = arma.safeParse(str, null);
  const add = (k, n = 1) => { if (typeof k === 'string' && k.trim()) m.set(k, (m.get(k) || 0) + n); };
  const walk = (x) => {
    if (!Array.isArray(x)) { if (typeof x === 'string') add(x); return; }
    // Arma kargo biçimi: [[sınıflar], [adetler]]
    if (x.length === 2 && Array.isArray(x[0]) && Array.isArray(x[1]) && x[0].length && x[0].length === x[1].length
      && x[0].every((s) => typeof s === 'string') && x[1].every((n) => typeof n === 'number')) {
      x[0].forEach((s, i) => add(s, x[1][i]));
      return;
    }
    // Sanal eşya: ["elma", 5]
    if (x.length === 2 && typeof x[0] === 'string' && typeof x[1] === 'number' && Number.isInteger(x[1]) && x[1] > 0 && x[1] < 1e6) {
      add(x[0], x[1]);
      return;
    }
    x.forEach(walk);
  };
  if (v !== null) walk(v);
  return m;
}
function bagDiff(a, b) {
  const add = [];
  const del = [];
  for (const [k, n] of b) { const d = n - (a.get(k) || 0); if (d > 0) add.push([k, d]); }
  for (const [k, n] of a) { const d = n - (b.get(k) || 0); if (d > 0) del.push([k, d]); }
  return { add, del };
}
function bagText(d) {
  const fmt = (list, sign) => {
    const shown = list.slice(0, 8).map(([k, n]) => `${sign}${n} ${items.label(k)}`);
    if (list.length > 8) shown.push(`(+${list.length - 8} çeşit daha)`);
    return shown.join(', ');
  };
  return [d.add.length ? fmt(d.add, '+') : '', d.del.length ? fmt(d.del, '−') : ''].filter(Boolean).join(' · ');
}
function licMap(str) { return new Map(arma.parseLicenses(str).map((l) => [l.key, l.value])); }
function posText(p) {
  const v = arma.safeParse(p, null);
  return Array.isArray(v) && v.length >= 2 && typeof v[0] === 'number' ? `${Math.round(v[0])}, ${Math.round(v[1])}` : '';
}

// ── Kaynak tablolar ──
const SOURCES = [
  {
    name: 'players', table: 'players', cats: ['para', 'lisans', 'ekipman', 'suc', 'oturum'], key: () => db.pidCol(),
    cols: () => present('players', ['name', 'cash', 'bankacc', 'coplevel', 'mediclevel', 'adminlevel', db.donatorCol(), 'civ_licenses', 'cop_licenses', 'med_licenses', 'civ_gear', 'cop_gear', 'med_gear', 'arrested', 'blacklist']),
    diff: diffPlayer,
  },
  {
    name: 'vehicles', table: 'vehicles', cats: ['arac'], key: () => 'id',
    cols: () => present('vehicles', ['pid', 'side', 'classname', 'alive', 'active', 'impound', 'inSellList', 'plate', 'plaka', 'color', 'tuning_data', 'inventory', 'gear']),
    diff: diffVehicle,
  },
  { name: 'houses', table: 'houses', cats: ['ev'], key: () => 'id', cols: () => present('houses', ['pid', 'pos', 'owned', 'garage']), diff: diffHouse },
  { name: 'containers', table: 'containers', cats: ['ev'], key: () => 'id', cols: () => present('containers', ['pid', 'classname', 'pos', 'inventory', 'gear', 'owned']), diff: diffContainer },
  { name: 'gangs', table: 'gangs', cats: ['cete'], key: () => 'id', cols: () => present('gangs', ['owner', 'name', 'members', 'maxmembers', 'bank', 'active']), diff: diffGang },
  { name: 'wanted', table: 'wanted', cats: ['suc'], key: () => 'wantedID', cols: () => present('wanted', ['wantedName', 'wantedCrimes', 'wantedBounty', 'active']), diff: diffWanted },
  { name: 'borsa', table: 'borsa', cats: ['borsa'], key: () => 'item', cols: () => present('borsa', ['price', 'soldAmount']), diff: diffBorsa },
];

// ── Oyuncu ──
function diffPlayer(o, n, pid, ctx) {
  if (!o && n) return ctx.ev({ cat: 'oturum', action: 'new', pid, name: n.name, text: 'Yeni oyuncu — sunucuya ilk kez girdi.' });
  if (o && !n) return ctx.ev({ cat: 'oturum', action: 'deleted', pid, name: o.name, text: 'Oyuncu kaydı veritabanından silindi.', family: 'player', alarmOutside: 'Oyuncu kaydı panel dışından silindi' });
  const name = n.name;
  if (has(n, 'name') && o.name !== n.name) ctx.ev({ cat: 'oturum', action: 'rename', pid, name, text: `İsim değişti: ${o.name} → ${n.name}`, data: { from: o.name, to: n.name } });

  if (has(n, 'cash') && has(n, 'bankacc')) {
    const dc = N(n.cash) - N(o.cash);
    const dbk = N(n.bankacc) - N(o.bankacc);
    if (dc || dbk) {
      const atm = dc && dc === -dbk;
      let text;
      if (atm) text = dbk > 0 ? `ATM: bankaya ${money(dbk)} yatırdı` : `ATM: bankadan ${money(-dbk)} çekti`;
      else text = [dc ? `Nakit ${signed(dc)}` : '', dbk ? `Banka ${signed(dbk)}` : ''].filter(Boolean).join(' · ');
      text += ` — şimdi nakit ${money(n.cash)}, banka ${money(n.bankacc)}`;
      ctx.ev({
        cat: 'para', action: atm ? 'atm' : 'money', pid, name, amount: dc + dbk, text, family: 'player',
        data: { cash: [N(o.cash), N(n.cash)], bank: [N(o.bankacc), N(n.bankacc)] }, alarmMoney: dc + dbk,
      });
      if (!atm) {
        if (dc) ctx.money.push({ pid, name, kind: 'cash', d: dc });
        if (dbk) ctx.money.push({ pid, name, kind: 'bank', d: dbk });
      }
    }
  }

  const LV = [['coplevel', 'Polis seviyesi'], ['mediclevel', 'Medic seviyesi'], ['adminlevel', 'Oyun içi admin seviyesi'], [db.donatorCol(), 'Donator seviyesi']];
  for (const [c, label] of LV) {
    if (!c || !has(n, c) || N(o[c]) === N(n[c])) continue;
    ctx.ev({ cat: 'lisans', action: 'level', pid, name, text: `${label}: ${N(o[c])} → ${N(n[c])}`, family: 'player', data: { col: c, from: N(o[c]), to: N(n[c]) }, alarmOutside: 'Seviye panel dışından değişti' });
  }

  for (const [c, side] of [['civ_licenses', 'sivil'], ['cop_licenses', 'polis'], ['med_licenses', 'medic']]) {
    if (!has(n, c) || o[c] === n[c]) continue;
    const a = licMap(o[c]);
    const b = licMap(n[c]);
    const got = [...b].filter(([k, v]) => v && !a.get(k)).map(([k]) => arma.licenseLabel(k));
    const lost = [...a].filter(([k, v]) => v && !b.get(k)).map(([k]) => arma.licenseLabel(k));
    if (got.length) ctx.ev({ cat: 'lisans', action: 'license_add', pid, name, text: `Lisans aldı (${side}): ${got.join(', ')}`, family: 'player', data: { col: c, list: got } });
    if (lost.length) ctx.ev({ cat: 'lisans', action: 'license_del', pid, name, text: `Lisansı gitti (${side}): ${lost.join(', ')}`, family: 'player', data: { col: c, list: lost } });
  }

  for (const [c, side] of [['civ_gear', 'Sivil'], ['cop_gear', 'Polis'], ['med_gear', 'Medic']]) {
    if (!has(n, c) || o[c] === n[c]) continue;
    const d = bagDiff(bag(o[c]), bag(n[c]));
    if (!d.add.length && !d.del.length) continue;
    ctx.ev({ cat: 'ekipman', action: 'gear', pid, name, text: `${side} envanteri: ${bagText(d)}`, data: { col: c, add: d.add, del: d.del } });
  }

  if (has(n, 'arrested') && N(o.arrested) !== N(n.arrested)) {
    ctx.ev({ cat: 'suc', action: N(n.arrested) ? 'jail' : 'release', pid, name, text: N(n.arrested) ? 'Hapse girdi.' : 'Hapisten çıktı.', family: 'player' });
  }
  if (has(n, 'blacklist') && N(o.blacklist) !== N(n.blacklist)) {
    ctx.ev({ cat: 'suc', action: 'blacklist', pid, name, text: N(n.blacklist) ? 'Kara listeye alındı.' : 'Kara listeden çıkarıldı.', family: 'player' });
  }
}

// ── Araç ──
function vName(r) {
  const plate = r.plate || r.plaka;
  return String(r.classname || 'araç') + (plate ? ` (${plate})` : '');
}
const SIDE_TR = { civ: 'sivil', cop: 'polis', med: 'medic', east: 'east', west: 'polis', guer: 'asi', ind: 'medic' };
function diffVehicle(o, n, id, ctx) {
  const base = { cat: 'arac', family: 'vehicle', data: { id } };
  if (!o && n) return ctx.ev({ ...base, action: 'buy', pid: n.pid, text: `Araç aldı: ${vName(n)}${n.side ? ' — ' + (SIDE_TR[n.side] || n.side) : ''}` });
  if (o && !n) return ctx.ev({ ...base, action: 'delete', pid: o.pid, text: `Araç kaydı silindi (satıldı ya da hurdaya gitti): ${vName(o)}` });
  const pid = n.pid;
  if (has(n, 'pid') && String(o.pid) !== String(n.pid)) ctx.ev({ ...base, action: 'transfer', pid: o.pid, tpid: n.pid, text: `Aracı devretti: ${vName(n)}` });
  if (has(n, 'alive') && N(o.alive) !== N(n.alive)) ctx.ev({ ...base, action: N(n.alive) ? 'restore' : 'destroyed', pid, text: N(n.alive) ? `Araç yeniden kullanılabilir oldu: ${vName(n)}` : `Araç imha oldu: ${vName(n)}` });
  if (has(n, 'active') && N(o.active) !== N(n.active)) ctx.ev({ ...base, action: N(n.active) ? 'spawn' : 'store', pid, text: N(n.active) ? `Garajdan çıkardı: ${vName(n)}` : `Garaja koydu: ${vName(n)}` });
  if (has(n, 'impound') && N(o.impound) !== N(n.impound)) ctx.ev({ ...base, action: N(n.impound) ? 'impound' : 'unimpound', pid, text: N(n.impound) ? `Araç çekildi: ${vName(n)}` : `Araç otoparktan alındı: ${vName(n)}` });
  if (has(n, 'inSellList') && N(o.inSellList) !== N(n.inSellList)) ctx.ev({ ...base, action: N(n.inSellList) ? 'listed' : 'unlisted', pid, text: N(n.inSellList) ? `Aracı satışa çıkardı: ${vName(n)}` : `Aracı satıştan kaldırdı: ${vName(n)}` });
  const mods = [];
  if (has(n, 'color') && String(o.color) !== String(n.color)) mods.push(`renk ${o.color} → ${n.color}`);
  for (const c of ['plate', 'plaka']) if (has(n, c) && String(o[c] || '') !== String(n[c] || '')) mods.push(`plaka ${o[c] || '—'} → ${n[c] || '—'}`);
  if (has(n, 'tuning_data') && String(o.tuning_data || '') !== String(n.tuning_data || '')) mods.push('tuning');
  if (mods.length) ctx.ev({ ...base, action: 'mod', pid, text: `Araç değiştirildi (${vName(n)}): ${mods.join(', ')}` });
  if ((has(n, 'inventory') && o.inventory !== n.inventory) || (has(n, 'gear') && o.gear !== n.gear)) {
    const a = bag(o.inventory); for (const [k, v] of bag(o.gear)) a.set(k, (a.get(k) || 0) + v);
    const b = bag(n.inventory); for (const [k, v] of bag(n.gear)) b.set(k, (b.get(k) || 0) + v);
    const d = bagDiff(a, b);
    if (d.add.length || d.del.length) ctx.ev({ ...base, action: 'trunk', pid, text: `Bagaj (${vName(n)}): ${bagText(d)}`, data: { id, add: d.add, del: d.del } });
  }
}

// ── Ev ve depo ──
function diffHouse(o, n, id, ctx) {
  const base = { cat: 'ev', family: 'house', data: { id } };
  const where = (r) => { const p = posText(r.pos); return p ? ` (konum ${p})` : ''; };
  const owned = (r) => r && (!has(r, 'owned') || N(r.owned) === 1);
  if (!owned(o) && owned(n)) return ctx.ev({ ...base, action: 'buy', pid: n.pid, text: `Ev satın aldı${where(n)}` });
  if (owned(o) && !owned(n)) return ctx.ev({ ...base, action: 'sell', pid: o.pid, text: `Evi elden çıktı (satıldı / silindi)${where(o)}` });
  if (!o || !n) return;
  if (String(o.pid) !== String(n.pid)) ctx.ev({ ...base, action: 'transfer', pid: o.pid, tpid: n.pid, text: `Ev devri${where(n)}` });
  if (has(n, 'garage') && N(o.garage) !== N(n.garage)) ctx.ev({ ...base, action: 'garage', pid: n.pid, text: N(n.garage) ? `Evine garaj aldı${where(n)}` : `Ev garajını sattı${where(n)}` });
}

function diffContainer(o, n, id, ctx) {
  const base = { cat: 'ev', family: 'house', data: { id } };
  if (!o && n) return ctx.ev({ ...base, action: 'storage_new', pid: n.pid, text: `Ev deposu kurdu: ${n.classname || 'kutu'}` });
  if (o && !n) return ctx.ev({ ...base, action: 'storage_del', pid: o.pid, text: `Ev deposu kaldırıldı: ${o.classname || 'kutu'}` });
  if (has(n, 'pid') && String(o.pid) !== String(n.pid)) ctx.ev({ ...base, action: 'transfer', pid: o.pid, tpid: n.pid, text: 'Ev deposu başka oyuncuya geçti' });
  if (o.inventory !== n.inventory || o.gear !== n.gear) {
    const a = bag(o.inventory); for (const [k, v] of bag(o.gear)) a.set(k, (a.get(k) || 0) + v);
    const b = bag(n.inventory); for (const [k, v] of bag(n.gear)) b.set(k, (b.get(k) || 0) + v);
    const d = bagDiff(a, b);
    const p = posText(n.pos);
    if (d.add.length || d.del.length) ctx.ev({ ...base, action: 'storage', pid: n.pid, text: `Ev deposu${p ? ' (' + p + ')' : ''}: ${bagText(d)}`, data: { id, add: d.add, del: d.del } });
  }
}

// ── Çete ──
function diffGang(o, n, id, ctx) {
  const base = { cat: 'cete', family: 'gang', targets: [String(id)], data: { id } };
  const nm = (r) => r.name || '#' + id;
  const active = (r) => r && (!has(r, 'active') || N(r.active) === 1);
  if (!active(o) && active(n)) return ctx.ev({ ...base, action: 'create', pid: n.owner, text: `Çete kurdu: ${nm(n)}` });
  if (active(o) && !active(n)) return ctx.ev({ ...base, action: 'disband', pid: o.owner, text: `Çete dağıldı: ${nm(o)}` });
  if (!o || !n) return;
  if (has(n, 'name') && o.name !== n.name) ctx.ev({ ...base, action: 'rename', pid: n.owner, text: `Çete adı değişti: ${o.name} → ${n.name}` });
  if (has(n, 'owner') && String(o.owner) !== String(n.owner)) ctx.ev({ ...base, action: 'owner', pid: o.owner, tpid: n.owner, text: `Çete liderliği devredildi: ${nm(n)}` });
  if (has(n, 'members') && o.members !== n.members) {
    const a = new Set(arma.stringList(o.members));
    const b = new Set(arma.stringList(n.members));
    for (const m of b) if (!a.has(m)) ctx.ev({ ...base, action: 'join', pid: m, text: `Çeteye katıldı: ${nm(n)}` });
    for (const m of a) if (!b.has(m)) ctx.ev({ ...base, action: 'leave', pid: m, text: `Çeteden ayrıldı / atıldı: ${nm(n)}` });
  }
  if (has(n, 'maxmembers') && N(o.maxmembers) !== N(n.maxmembers)) ctx.ev({ ...base, action: 'upgrade', pid: n.owner, text: `Çete kapasitesi: ${N(o.maxmembers)} → ${N(n.maxmembers)} (${nm(n)})` });
  if (has(n, 'bank') && N(o.bank) !== N(n.bank)) {
    const d = N(n.bank) - N(o.bank);
    ctx.ev({ ...base, cat: 'cete', action: 'bank', pid: n.owner, amount: d, text: `Çete kasası (${nm(n)}): ${signed(d)} — şimdi ${money(n.bank)}`, data: { id, bank: [N(o.bank), N(n.bank)] } });
  }
}

// ── Aranma ──
function diffWanted(o, n, pid, ctx) {
  const base = { cat: 'suc', family: 'wanted', pid };
  const active = (r) => r && (!has(r, 'active') || N(r.active) === 1);
  const crimes = (r) => arma.stringList(r && r.wantedCrimes);
  if (!active(o) && active(n)) {
    const c = crimes(n);
    return ctx.ev({ ...base, action: 'wanted', name: n.wantedName, amount: N(n.wantedBounty), text: `Aranma listesine girdi — ödül ${money(n.wantedBounty)}${c.length ? ` (suç kodları: ${c.join(', ')})` : ''}` });
  }
  if (active(o) && !active(n)) return ctx.ev({ ...base, action: 'wanted_clear', name: o.wantedName, text: 'Aranma kaydı kapandı (yakalandı, ödendi ya da temizlendi).' });
  if (active(o) && active(n) && (N(o.wantedBounty) !== N(n.wantedBounty) || o.wantedCrimes !== n.wantedCrimes)) {
    const count = (arr) => arr.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
    const before = count(crimes(o));
    const added = [];
    for (const [x, c] of count(crimes(n))) for (let i = 0; i < c - (before.get(x) || 0); i++) added.push(x);
    ctx.ev({ ...base, action: 'wanted_up', name: n.wantedName, amount: N(n.wantedBounty), text: `Aranma ödülü: ${money(o.wantedBounty)} → ${money(n.wantedBounty)}${added.length ? ` (yeni suç: ${added.join(', ')})` : ''}` });
  }
}

// ── Borsa ──
function diffBorsa(o, n, item, ctx) {
  if (!o || !n) return;
  const parts = [];
  if (has(n, 'price') && N(o.price) !== N(n.price)) parts.push(`fiyat ${money(o.price)} → ${money(n.price)}`);
  if (has(n, 'soldAmount') && N(o.soldAmount) !== N(n.soldAmount)) {
    const d = N(n.soldAmount) - N(o.soldAmount);
    parts.push(`${d > 0 ? '+' : ''}${d.toLocaleString('tr-TR')} adet satış`);
  }
  if (parts.length) ctx.ev({ cat: 'borsa', action: 'price', family: 'borsa', targets: [item], name: items.label(item), text: `${items.label(item)}: ${parts.join(' · ')}`, data: { item, price: [N(o.price), N(n.price)] } });
}

// ══ Tarama ══
const status = { lastAt: null, lastMs: 0, lastEvents: 0, lastError: null, tracked: {}, baselined: [], scans: 0, running: false };
let busy = false;
let transferPool = [];

function md5(s) { return crypto.createHash('md5').update(s).digest('hex'); }

async function scanSource(q, src, ctx) {
  if (!db.hasTable(src.table)) return;
  const key = src.key();
  if (!db.hasCol(src.table, key)) return;
  const cols = src.cols();
  if (!cols.length) return;
  const sig = md5([src.table, key, ...cols].join('|'));
  const T = db.id(src.table);
  const K = db.id(key);
  const hashExpr = `MD5(CONCAT_WS(0x1f, ${cols.map((c) => `COALESCE(CAST(${db.id(c)} AS BINARY), 0x00)`).join(', ')}))`;
  const live = await q(`SELECT CAST(${K} AS CHAR) AS k, ${hashExpr} AS h FROM ${T}`);
  const stored = await q('SELECT k, h FROM panel_watch_rows WHERE src = ?', [src.name]);
  const sm = new Map(stored.map((r) => [String(r.k), r.h]));
  const base = sm.get(SIG_KEY);
  sm.delete(SIG_KEY);
  const lm = new Map();
  for (const r of live) if (r.k !== null && r.k !== '' && String(r.k) !== SIG_KEY) lm.set(String(r.k), r.h);
  status.tracked[src.name] = lm.size;

  const baseline = base !== sig;
  if (baseline && base) await q('DELETE FROM panel_watch_rows WHERE src = ?', [src.name]);
  const changed = baseline ? [...lm.keys()] : [...lm].filter(([k, h]) => sm.get(k) !== h).map(([k]) => k);
  const removed = baseline ? [] : [...sm.keys()].filter((k) => !lm.has(k));

  const newRows = new Map();
  for (let i = 0; i < changed.length; i += 500) {
    const chunk = changed.slice(i, i + 500);
    const rows = await q(`SELECT CAST(${K} AS CHAR) AS __k, ${cols.map((c) => db.id(c)).join(', ')} FROM ${T} WHERE ${K} IN (?)`, [chunk]);
    for (const r of rows) { const k = String(r.__k); delete r.__k; newRows.set(k, r); }
  }

  if (!baseline) {
    const oldRows = new Map();
    const need = [...changed.filter((k) => sm.has(k)), ...removed];
    for (let i = 0; i < need.length; i += 500) {
      const rows = await q('SELECT k, rowdata FROM panel_watch_rows WHERE src = ? AND k IN (?)', [src.name, need.slice(i, i + 500)]);
      for (const r of rows) { try { oldRows.set(String(r.k), JSON.parse(r.rowdata)); } catch (_) { /* bozuk kayıt */ } }
    }
    for (const k of changed) {
      if (!newRows.has(k)) continue;
      try { src.diff(oldRows.get(k) || null, newRows.get(k), k, ctx); } catch (e) { ctx.errors.push(`${src.name}#${k}: ${e.message}`); }
    }
    for (const k of removed) {
      try { src.diff(oldRows.get(k) || null, null, k, ctx); } catch (e) { ctx.errors.push(`${src.name}#${k}: ${e.message}`); }
    }
  } else {
    status.baselined.push(src.name);
  }

  const up = changed.filter((k) => newRows.has(k)).map((k) => [src.name, k.slice(0, 64), lm.get(k), JSON.stringify(newRows.get(k))]);
  for (let i = 0; i < up.length; i += 100) {
    await q('INSERT INTO panel_watch_rows (src, k, h, rowdata) VALUES ? ON DUPLICATE KEY UPDATE h = VALUES(h), rowdata = VALUES(rowdata)', [up.slice(i, i + 100)]);
  }
  for (let i = 0; i < removed.length; i += 500) {
    await q('DELETE FROM panel_watch_rows WHERE src = ? AND k IN (?)', [src.name, removed.slice(i, i + 500)]);
  }
  await q('INSERT INTO panel_watch_rows (src, k, h, rowdata) VALUES (?, ?, ?, NULL) ON DUPLICATE KEY UPDATE h = VALUES(h)', [src.name, SIG_KEY, sig]);
}

function windowMs() { return Math.max(120000, interval() * 2500); }
function interval() { return Math.min(600, Math.max(10, settings.int('gamelog_interval', 30))); }

async function finalize(q, ctx, cats) {
  const events = ctx.events;
  // İsimleri tamamla
  const need = new Set();
  for (const e of events) { if (e.pid && !e.name) need.add(String(e.pid)); if (e.tpid && !e.tname) need.add(String(e.tpid)); }
  const names = new Map();
  if (need.size && db.hasTable('players')) {
    const list = [...need];
    for (let i = 0; i < list.length; i += 500) {
      const rows = await q(`SELECT CAST(${db.id(db.pidCol())} AS CHAR) AS p, name FROM players WHERE ${db.id(db.pidCol())} IN (?)`, [list.slice(i, i + 500)]);
      for (const r of rows) names.set(String(r.p), r.name);
    }
  }
  const win = windowMs();
  const th = settings.int('gamelog_alarm_money', 1000000);
  for (const e of events) {
    if (e.pid && !e.name) e.name = names.get(String(e.pid)) || '';
    if (e.tpid && !e.tname) e.tname = names.get(String(e.tpid)) || '';
    if (e.family) e.by = touch.find(e.family, [e.pid, e.tpid, ...(e.targets || [])], win);
    if (!e.by && e.alarmOutside) { e.flag = 1; e.data = { ...(e.data || {}), _r: e.alarmOutside }; }
    if (!e.by && th > 0 && e.alarmMoney !== undefined && e.alarmMoney >= th) { e.flag = 1; e.data = { ...(e.data || {}), _r: 'Tek seferde büyük para artışı' }; }
  }

  try { await explainMoney(q, events); } catch (e) { ctx.errors.push('kaynak arama: ' + e.message); }

  // Olası transferler: bir oyuncudan çıkan para başka birine girdiyse (10 dk içinde) eşleştir
  const now = Date.now();
  const min = Math.max(1, settings.int('gamelog_transfer_min', 10000));
  const touched = new Set(events.filter((e) => e.cat === 'para' && e.by).map((e) => String(e.pid)));
  transferPool = transferPool.filter((x) => now - x.at < 10 * 60 * 1000);
  const fresh = ctx.money.filter((m) => !touched.has(String(m.pid)) && Math.abs(m.d) >= min).map((m) => ({ ...m, at: now }));
  const all = [...transferPool, ...fresh];
  const fits = (inc, dec) => !dec.used && !inc.used && dec.d < 0 && inc.d > 0 && dec.pid !== inc.pid && dec.kind === inc.kind
    && -dec.d >= inc.d && -dec.d <= inc.d * (inc.kind === 'bank' ? 1.15 : 1);
  for (const x of fresh) {
    const cands = all.filter((y) => (x.d > 0 ? fits(x, y) : fits(y, x)));
    if (!cands.length) continue;
    cands.sort((a, b) => Math.abs(Math.abs(a.d) - Math.abs(x.d)) - Math.abs(Math.abs(b.d) - Math.abs(x.d)) || b.at - a.at);
    const y = cands[0];
    const inc = x.d > 0 ? x : y;
    const dec = x.d > 0 ? y : x;
    inc.used = true; dec.used = true;
    const fee = -dec.d - inc.d;
    events.push({
      cat: 'para', action: 'transfer', pid: dec.pid, name: dec.name, tpid: inc.pid, tname: inc.name, amount: inc.d,
      text: `Olası ${inc.kind === 'bank' ? 'banka havalesi' : 'elden para verme'}: ${money(inc.d)}${fee > 0 ? ` (gönderenden ${money(-dec.d)} çıktı, fark ${money(fee)} kesinti)` : ''}`,
      flag: th > 0 && inc.d >= th ? 1 : 0, data: { kind: inc.kind, ...(th > 0 && inc.d >= th ? { _r: 'Büyük para transferi' } : {}) },
    });
  }
  transferPool = all.filter((x) => !x.used);

  return events.filter((e) => cats[e.cat] !== false).map((e) => {
    const out = { ...e };
    delete out.family; delete out.targets; delete out.alarmOutside; delete out.alarmMoney;
    return out;
  });
}

// ── Sunucu log modülü (A3Log satırları) ──
async function ingestServerLog(q, cats) {
  if (!db.hasTable('panel_serverlog')) return 0;
  const rows = await q('SELECT id, created_at, cat, line, sender FROM panel_serverlog ORDER BY id LIMIT 5000');
  if (!rows.length) return 0;
  status.serverLogAt = Date.now();
  status.serverLines = (status.serverLines || 0) + rows.length;
  // AdminParaLog ile aynı satır ParaLog'a da yazılır: tek kayıt kalsın (admin işaretli)
  const adminLines = new Set(rows.filter((r) => r.cat === 'AdminParaLog').map((r) => r.line));
  const events = [];
  const devRows = rows.filter((r) => r.cat === 'CihazLog');
  if (devRows.length) {
    try { for (const e of await devices.ingest(devRows)) if (cats[e.cat] !== false) events.push(e); } catch (err) { console.error('[oyun logu] cihaz kimliği:', err.message); }
  }
  for (const r of rows) {
    if (r.cat === 'CihazLog') continue;
    if (r.cat === 'ParaLog' && adminLines.has(r.line)) continue;
    if (r.cat === 'ChatLog') status.chatFromServerAt = Date.now();
    const e = serverlog.parse(r.cat, r.line, r.sender);
    if (!e || cats[e.cat] === false) continue;
    e.at = r.created_at;
    events.push(e);
  }
  // İsimsiz satırlara veritabanından isim
  const need = [...new Set(events.filter((e) => e.pid && !e.name).map((e) => e.pid))];
  if (need.length && db.hasTable('players')) {
    const names = new Map((await q(`SELECT CAST(${db.id(db.pidCol())} AS CHAR) AS p, name FROM players WHERE ${db.id(db.pidCol())} IN (?)`, [need])).map((x) => [x.p, x.name]));
    for (const e of events) if (e.pid && !e.name) e.name = names.get(e.pid) || '';
  }
  await gamelog.add(events);
  await q('DELETE FROM panel_serverlog WHERE id <= ?', [rows[rows.length - 1].id]);
  return events.length;
}

// Büyük para artışının kaynağını sunucu loglarında arar (son 30 dk: satış, verilen para, soygun, ödül…)
// Gelen para = bu oyuncunun +yönlü satırları + karşı tarafın ona verdiği (mirror, karşı tarafın yönü -) satırlar
async function explainMoney(q, events) {
  const big = events.filter((e) => e.cat === 'para' && e.alarmMoney !== undefined && e.alarmMoney > 0 && e.flag);
  for (const e of big) {
    const rows = await q(
      `SELECT name, pid, tname, tpid, text, amount, src, msrc, dir, mirror, data FROM panel_gamelog
       WHERE created_at > GREATEST(NOW() - INTERVAL 30 MINUTE, COALESCE((SELECT MAX(g2.created_at) FROM panel_gamelog g2 WHERE g2.pid = ? AND g2.action IN ('money','atm')), '2000-01-01'))
       AND action LIKE '%Log' AND flag = 0 AND amount IS NOT NULL
       AND ((pid = ? AND dir = 1) OR (tpid = ? AND mirror = 1 AND dir = -1)) ORDER BY id DESC LIMIT 10`, [e.pid, e.pid, e.pid]);
    if (!rows.length) {
      e.data = { ...(e.data || {}), _r: 'Tek seferde büyük para artışı — sunucu logunda kaynağı yok' };
      continue;
    }
    const sum = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
    const src = rows.slice(0, 3).map((r) => {
      let d = {};
      try { d = JSON.parse(r.data || '{}'); } catch (_) { d = {}; }
      if (r.tpid === e.pid && r.pid !== e.pid) return `${r.name}${d.admin ? ' (admin)' : ''} → ${r.msrc || r.src} ${money(r.amount)}`;
      return `${r.src || r.text.split(' — ')[0]} ${money(r.amount)}`;
    });
    e.data = { ...(e.data || {}), src };
    e.text += ` · Kaynak: ${src.join('; ')}`;
    if (sum >= e.alarmMoney * 0.8) { e.flag = 0; delete e.data._r; }
    else e.data._r = 'Tek seferde büyük para artışı — kaynağın sadece bir kısmı sunucu logunda var';
  }
}

async function scan() {
  if (busy) return { ok: false, error: 'Tarama zaten sürüyor.' };
  if (!db.isReady() || !db.getPool()) return { ok: false, error: 'Veritabanı bağlı değil.' };
  if (!settings.moduleOn('gamelog')) return { ok: false, error: 'Oyun logu kapalı (Ayarlar > Oyun Logu).' };
  busy = true;
  status.running = true;
  const t0 = Date.now();
  let conn = null;
  let locked = false;
  try {
    conn = await db.getPool().getConnection();
    const q = async (sql, params) => (await conn.query(sql, params))[0];
    const [lock] = await q("SELECT GET_LOCK('armapanel_watch', 0) AS l");
    if (!lock || Number(lock.l) !== 1) return { ok: false, error: 'Aynı veritabanını kullanan başka bir panel şu an tarama yapıyor.' };
    locked = true;
    const cats = settings.gamelogCats();
    const ctx = { events: [], money: [], errors: [], ev(e) { this.events.push(e); } };
    status.baselined = [];
    let srvCount = 0;
    try { srvCount = await ingestServerLog(q, cats); } catch (e) { ctx.errors.push('sunucu logu: ' + e.message); }
    for (const src of SOURCES) {
      if (!src.cats.some((c) => cats[c])) continue;
      try { await scanSource(q, src, ctx); } catch (e) { ctx.errors.push(`${src.name}: ${e.message}`); }
    }
    const events = await finalize(q, ctx, cats);
    await gamelog.add(events);
    status.lastAt = Date.now();
    status.lastMs = Date.now() - t0;
    status.lastEvents = events.length + srvCount;
    status.scans++;
    status.lastError = ctx.errors.length ? ctx.errors.slice(0, 3).join(' | ') : null;
    if (ctx.errors.length) console.error('[oyun logu] tarama hataları:', ctx.errors.slice(0, 5).join(' | '));
    return { ok: true, events: events.length + srvCount, ms: status.lastMs, baselined: status.baselined };
  } catch (e) {
    status.lastError = e.message;
    console.error('[oyun logu] tarama başarısız:', e.message);
    return { ok: false, error: e.message };
  } finally {
    if (conn) {
      if (locked) { try { await conn.query("SELECT RELEASE_LOCK('armapanel_watch')"); } catch (_) { /* yok */ } }
      conn.release();
    }
    busy = false;
    status.running = false;
  }
}

// ══ RCON: giriş / çıkış, chat, BattlEye kick ══
// Oturum anahtarı slot|ip|isim: bağlantı boyunca değişmez (GUID doğrulanınca ya da Steam64 bulununca kaymaz).
// Kimlik BE GUID'idir: her Steam64'ün tek bir GUID'i vardır, yani farklı GUID = farklı Steam hesabı.
let sessions = new Map(); // anahtar → { p, since, joined, ipChecked }
let sessConn = null;
const ipSeen = new Map(); // ip → Map(guid → { name, pid, at })
const multiSent = new Map(); // "ip|guidA|guidB" → son alarm zamanı (aynı çift için 24 saatte bir)
let ipHistoryLoaded = false;
let chatBuf = [];
let chatTimer = null;
const DAY = 24 * 3600 * 1000;

function durText(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h ? `${h} sa ${m} dk` : `${Math.max(1, m)} dk`;
}

const sessKey = (p) => `${p.slot}|${p.ip || ''}|${p.name}`;
const isSteam = (s) => /^\d{17}$/.test(String(s || ''));

function ipWhitelist() {
  return new Set(String(settings.get('gamelog_ip_whitelist') || '').split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean));
}

function rememberIp(p, now) {
  if (!p.ip || !p.guid) return;
  const seen = ipSeen.get(p.ip) || new Map();
  const old = seen.get(p.guid);
  seen.set(p.guid, { name: p.dbName || p.name || (old && old.name) || '', pid: p.pid || (old && old.pid) || '', at: now });
  ipSeen.set(p.ip, seen);
}

// Panel yeniden başlasa da son 24 saatin girişleri hatırlansın
async function loadIpHistory() {
  if (ipHistoryLoaded) return;
  ipHistoryLoaded = true;
  try {
    const rows = await db.query("SELECT pid, name, action, data, UNIX_TIMESTAMP(created_at) AS ts FROM panel_gamelog WHERE cat = 'oturum' AND action IN ('join', 'multi') AND created_at > NOW() - INTERVAL 1 DAY ORDER BY id");
    for (const r of rows) {
      let d = {};
      try { d = JSON.parse(r.data || '{}') || {}; } catch (_) { /* boş */ }
      const at = Number(r.ts) * 1000;
      if (r.action === 'join' && d.ip && /^[0-9a-f]{32}$/.test(d.guid || '')) {
        const seen = ipSeen.get(d.ip) || new Map();
        seen.set(d.guid, { name: r.name, pid: r.pid || '', at });
        ipSeen.set(d.ip, seen);
      } else if (r.action === 'multi' && d.pair) multiSent.set(d.pair, at);
    }
  } catch (_) { /* tablo henüz yoksa sorun değil */ }
}

// Aynı IP'den son 24 saatte BAŞKA bir Steam hesabı girmiş mi?
function checkSameIp(p, now, events) {
  if (!p.ip || !p.guid || /^127\./.test(p.ip)) return;
  if (settings.get('gamelog_multi_ip') === '0' || ipWhitelist().has(p.ip)) { rememberIp(p, now); return; }
  const seen = ipSeen.get(p.ip) || new Map();
  for (const [g, v] of seen) if (now - v.at > DAY) seen.delete(g);
  const others = [...seen].filter(([g]) => g !== p.guid);
  rememberIp(p, now);
  if (!others.length) return;
  const fresh = others.filter(([g]) => {
    const pair = [p.ip, ...[p.guid, g].sort()].join('|');
    const last = multiSent.get(pair);
    return !(last && now - last < DAY);
  });
  for (const [k, t] of multiSent) if (now - t > DAY) multiSent.delete(k);
  if (!fresh.length) return;
  for (const [g] of fresh) multiSent.set([p.ip, ...[p.guid, g].sort()].join('|'), now);
  const [og, ov] = fresh[fresh.length - 1];
  const list = fresh.map(([, v]) => `${v.name || '?'}${isSteam(v.pid) ? ` (${v.pid})` : ''}`).join(', ');
  events.push({
    cat: 'oturum', action: 'multi', pid: p.pid || '', name: p.dbName || p.name, tpid: isSteam(ov.pid) ? ov.pid : '', tname: ov.name, flag: 1,
    text: `Aynı IP'den farklı Steam hesabı: ${list} (son 24 saat)`,
    data: { ip: p.ip, guid: p.guid, other_guid: og, others: fresh.filter(([, v]) => isSteam(v.pid)).map(([, v]) => ({ pid: v.pid, name: v.name })), pair: [p.ip, ...[p.guid, og].sort()].join('|'), _r: 'Aynı IP, farklı Steam UID' },
  });
}

function onPlayers(list) {
  try {
    if (!db.isReady() || !settings.moduleOn('gamelog')) return;
    if (!ipHistoryLoaded) { loadIpHistory().then(() => onPlayers(list)).catch(() => {}); return; }
    const cats = settings.gamelogCats();
    const now = Date.now();
    const cur = new Map();
    for (const p of list) cur.set(sessKey(p), p);
    if (sessConn !== rcon.connectedAt) {
      // (Yeniden) bağlanınca o an içeride olanlar giriş sayılmaz, sadece IP'leri hatırlanır
      sessConn = rcon.connectedAt;
      sessions = new Map([...cur].map(([k, p]) => [k, { p, since: now, joined: true, ipChecked: true }]));
      cur.forEach((p) => rememberIp(p, now));
      return;
    }
    const events = [];
    for (const [k, p] of cur) {
      let s = sessions.get(k);
      if (!s) { s = { p, since: now, joined: false, ipChecked: false }; sessions.set(k, s); }
      s.p = p;
      // Giriş kaydı: Steam64 bulununca (yeni oyuncuda en geç 90 sn sonra) bir kez yazılır
      if (!s.joined && (p.pid || now - s.since > 90 * 1000)) {
        s.joined = true;
        events.push({ cat: 'oturum', action: 'join', ago: now - s.since, pid: p.pid || '', name: p.dbName || p.name, text: `Sunucuya girdi${p.dbName && p.dbName !== p.name ? ` (oyundaki adı: ${p.name})` : ''}`, data: { ip: p.ip || '', slot: p.slot, guid: p.guid } });
      }
      // IP kontrolü: GUID belli olunca bir kez (GUID = Steam hesabı)
      if (!s.ipChecked && p.guid && (p.pid || now - s.since > 90 * 1000)) {
        s.ipChecked = true;
        checkSameIp(p, now, events);
      } else if (s.ipChecked) rememberIp(p, now);
    }
    for (const [k, s] of sessions) {
      if (cur.has(k)) continue;
      sessions.delete(k);
      if (!s.joined) continue; // kimliği belli olmadan çıkan (lobiden dönen) için kayıt yok
      const sec = Math.round((now - s.since) / 1000);
      events.push({ cat: 'oturum', action: 'leave', pid: s.p.pid || '', name: s.p.dbName || s.p.name, text: `Sunucudan çıktı — ${durText(sec)} oynadı`, data: { seconds: sec } });
    }
    const out = events.filter((e) => cats[e.cat] !== false);
    if (out.length) markBanEvasion(out).then(() => gamelog.add(out)).catch((e) => console.error('[oyun logu] oturum kaydı yazılamadı:', e.message));
  } catch (e) {
    console.error('[oyun logu] oturum:', e.message);
  }
}

// Aynı IP'deki diğer hesaplardan biri banlıysa alarmı ağırlaştır
async function markBanEvasion(events) {
  for (const e of events) {
    if (e.action !== 'multi' || !e.data || !e.data.others || !e.data.others.length) continue;
    const bans = await devices.activeBans(e.data.others.map((o) => o.pid));
    if (!bans.size) continue;
    const hit = e.data.others.find((o) => bans.has(o.pid));
    e.tpid = hit.pid;
    e.tname = hit.name;
    e.text = 'BANLI hesapla aynı IP — ' + e.text;
    e.data._r = 'Ban kaçırma şüphesi (aynı IP)';
  }
}

function onLine(entry) {
  try {
    if (!db.isReady() || !settings.moduleOn('gamelog')) return;
    const cats = settings.gamelogCats();
    if (entry.type === 'chat' && cats.chat && !(status.chatFromServerAt && Date.now() - status.chatFromServerAt < 10 * 60 * 1000)) {
      const m = /^\((\w+)\)\s+(.+?):\s([\s\S]*)$/.exec(entry.text);
      if (!m) return;
      const p = rcon.players.find((x) => x.name === m[2]);
      chatBuf.push({ cat: 'chat', action: m[1].toLowerCase().slice(0, 24), pid: p && p.pid ? p.pid : '', name: p && p.dbName ? p.dbName : m[2], text: m[3], data: { ch: m[1] } });
      if (!chatTimer) chatTimer = setTimeout(flushChat, 4000);
      return;
    }
    if (entry.type === 'kick' && cats.oturum) {
      const m = /^Player #\d+ (.+?) \(([0-9a-f]{32})\) has been kicked by BattlEye: ([\s\S]*)$/i.exec(entry.text);
      if (!m) return;
      const hit = rcon.guidMap.get(m[2].toLowerCase());
      const reason = m[3].trim();
      const bad = !/^Admin (Kick|Ban)/i.test(reason) && /ban|hack|cheat/i.test(reason);
      gamelog.add([{
        cat: 'oturum', action: 'kick', pid: hit ? hit.pid : '', name: hit ? hit.name : m[1], text: `BattlEye tarafından atıldı: ${reason}`,
        flag: bad ? 1 : 0, data: { guid: m[2], ...(bad ? { _r: 'BattlEye ban / hile şüphesi' } : {}) },
      }]).catch(() => {});
    }
  } catch (e) {
    console.error('[oyun logu] konsol:', e.message);
  }
}

function flushChat() {
  chatTimer = null;
  const list = chatBuf.splice(0, chatBuf.length);
  if (list.length) gamelog.add(list).catch((e) => console.error('[oyun logu] chat yazılamadı:', e.message));
}

// ══ Zamanlayıcılar ══
let loopTimer = null;
let maintTimer = null;
let started = false;
let lastEconomy = 0;
let lastCleanup = 0;

async function maintenance() {
  if (!db.isReady() || !settings.moduleOn('gamelog')) return;
  const now = Date.now();
  try {
    if (now - lastEconomy >= 15 * 60 * 1000) {
      lastEconomy = now;
      await gamelog.sampleEconomy(rcon.isConnected() ? rcon.players.length : null);
    }
    if (now - lastCleanup >= 60 * 60 * 1000) {
      lastCleanup = now;
      await gamelog.cleanup();
      await gamelog.refreshAlarmCount();
    }
  } catch (e) {
    console.error('[oyun logu] bakım:', e.message);
  }
}

// v1.5 öncesi sunucu logu satırlarına para yönü ve kaynak ekler (bir kerelik, parça parça)
let backfillRunning = false;
async function backfillFlow() {
  if (backfillRunning || settings.get('gamelog_flow_backfill') === '1' || !db.hasCol('panel_gamelog', 'src')) return;
  backfillRunning = true;
  try {
    let last = 0;
    for (;;) {
      const rows = await db.query(`SELECT id, action, data FROM panel_gamelog WHERE id > ? AND action LIKE '%Log' AND src = '' ORDER BY id LIMIT 500`, [last]);
      if (!rows.length) break;
      last = rows[rows.length - 1].id;
      for (const r of rows) {
        let d = {};
        try { d = JSON.parse(r.data || '{}') || {}; } catch (_) { continue; }
        if (!d.srv || !d.raw) continue;
        const e = serverlog.parse(r.action, d.raw, '');
        if (!e) continue;
        await db.query('UPDATE panel_gamelog SET cat = ?, dir = ?, src = ?, mirror = ?, msrc = ? WHERE id = ?', [e.cat, e.dir || 0, String(e.src || '').slice(0, 64), e.mirror ? 1 : 0, String(e.msrc || '').slice(0, 64), r.id]);
      }
      await new Promise((ok) => setTimeout(ok, 200));
    }
    await settings.setMany({ gamelog_flow_backfill: '1' });
  } catch (e) {
    console.error('[oyun logu] eski kayıtlara para yönü eklenemedi:', e.message);
  } finally {
    backfillRunning = false;
  }
}

function schedule() {
  clearTimeout(loopTimer);
  loopTimer = setTimeout(async () => {
    await scan().catch(() => {});
    schedule();
  }, interval() * 1000);
}

function start() {
  if (!started) {
    started = true;
    rcon.on('players', onPlayers);
    rcon.on('line', onLine);
    maintTimer = setInterval(maintenance, 60 * 1000);
  }
  gamelog.refreshAlarmCount();
  setTimeout(maintenance, 5000);
  setTimeout(() => backfillFlow().catch(() => {}), 15000);
  // İlk tarama kısa süre sonra; sonra ayarlardaki aralıkla
  clearTimeout(loopTimer);
  loopTimer = setTimeout(async () => { await scan().catch(() => {}); schedule(); }, 3000);
}

function stop() {
  clearTimeout(loopTimer);
  clearInterval(maintTimer);
  if (chatTimer) { clearTimeout(chatTimer); flushChat(); }
}

function getStatus() {
  return { ...status, interval: interval(), enabled: settings.moduleOn('gamelog') };
}

module.exports = { start, stop, scan, schedule, getStatus, _test: { bag, bagDiff, bagText } };
