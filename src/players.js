'use strict';
// Oyuncu verisi: düzenlenebilir alanlar, okuma yardımcıları, lisans listeleri.
const db = require('./db');
const arma = require('./arma');
const settings = require('./settings');

// key → { col, perm, type, offline (oyun senkronda üzerine yazar mı), label, maxKey }
function fields() {
  const f = {
    cash: { col: 'cash', perm: 'players.money', type: 'money', offline: true, label: 'Nakit' },
    bankacc: { col: 'bankacc', perm: 'players.money', type: 'money', offline: true, label: 'Banka' },
    coplevel: { col: 'coplevel', perm: 'players.cop', type: 'level', maxKey: 'max_cop', label: 'Polis seviyesi' },
    mediclevel: { col: 'mediclevel', perm: 'players.medic', type: 'level', maxKey: 'max_medic', label: 'Medic seviyesi' },
    adminlevel: { col: 'adminlevel', perm: 'players.admin', type: 'level', maxKey: 'max_admin', label: 'Admin seviyesi' },
    donator: { col: db.donatorCol(), perm: 'players.donator', type: 'level', maxKey: 'max_donator', label: 'Donator seviyesi' },
    blacklist: { col: 'blacklist', perm: 'players.blacklist', type: 'bool', label: 'Kara liste' },
  };
  for (const [k, v] of Object.entries(f)) if (!v.col || !db.hasCol('players', v.col)) delete f[k];
  return f;
}

function moneyMax(col) {
  const info = db.colInfo('players', col);
  return info && /bigint/i.test(info.type) ? 9007199254740991 : 2147483647;
}

// Kullanıcıdan gelen değeri alanın tipine göre doğrular; geçersizse hata fırlatır.
function normalize(field, raw) {
  if (field.type === 'money') {
    const n = parseMoney(raw);
    return Math.min(Math.max(n, 0), moneyMax(field.col));
  }
  if (field.type === 'level') {
    const n = parseInt(raw, 10);
    const max = settings.int(field.maxKey, 10);
    if (!Number.isInteger(n) || n < 0 || n > max) throw new Error(`Seviye 0 ile ${max} arasında olmalı.`);
    return String(n); // enum kolonlarına sayı değil metin gönderilmeli (yoksa sıra numarası sanılır)
  }
  if (field.type === 'bool') {
    return raw === true || raw === '1' || raw === 1 || raw === 'true' ? 1 : 0;
  }
  throw new Error('Bilinmeyen alan.');
}

// "1.250.000", "1 250 000", "1250000" kabul edilir; boş, harf ya da kuruş (,50) reddedilir.
function parseMoney(raw) {
  const s = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!/^-?\d[\d. ]*$/.test(s)) throw new Error('Geçersiz tutar — sadece rakam girin (kuruş kullanılmaz).');
  const n = Number(s.replace(/[. ]/g, ''));
  if (!Number.isSafeInteger(n)) throw new Error('Geçersiz tutar.');
  return n;
}

async function get(pid) {
  if (!db.hasTable('players')) return null;
  return db.one(`SELECT * FROM players WHERE ${db.id(db.pidCol())} = ? LIMIT 1`, [String(pid)]);
}

function pidOf(row) {
  return row ? String(row[db.pidCol()] || '') : '';
}

const LICENSE_COLS = [
  ['civ_licenses', 'Sivil'],
  ['cop_licenses', 'Polis'],
  ['med_licenses', 'Medic'],
];

function licenseCols() {
  return LICENSE_COLS.filter(([c]) => db.hasCol('players', c));
}

// Bir lisans kolonunda sunucudaki bütün oyuncularda geçen anahtarların birleşimi (10 dk önbellek).
const unionCache = new Map();
async function licenseUnion(col) {
  if (!licenseCols().some(([c]) => c === col)) return [];
  const hit = unionCache.get(col);
  if (hit && Date.now() - hit.t < 10 * 60 * 1000) return hit.keys;
  const rows = await db.query(`SELECT ${db.id(col)} AS v FROM players WHERE ${db.id(col)} IS NOT NULL AND ${db.id(col)} <> '' AND ${db.id(col)} <> '"[]"' LIMIT 5000`);
  const keys = [];
  const seen = new Set();
  for (const r of rows) {
    for (const l of arma.parseLicenses(r.v)) if (!seen.has(l.key)) { seen.add(l.key); keys.push(l.key); }
  }
  unionCache.set(col, { t: Date.now(), keys });
  return keys;
}

// Oyuncunun lisanslarını, sunucuda var olan bütün lisanslarla birlikte döndürür.
async function licenseView(row, col) {
  const own = arma.parseLicenses(row[col]);
  const map = new Map(own.map((l) => [l.key, l.value]));
  const union = await licenseUnion(col);
  const keys = [...own.map((l) => l.key), ...union.filter((k) => !map.has(k))];
  return keys.map((k) => ({ key: k, value: !!map.get(k), label: arma.licenseLabel(k) }));
}

function invalidateUnion() { unionCache.clear(); }

module.exports = { parseMoney, fields, normalize, get, pidOf, licenseCols, licenseUnion, licenseView, invalidateUnion, moneyMax };
