'use strict';
// Veritabanı katmanı: tek bağlantı havuzu, tablo/kolon algılama, yardımcı sorgular.
// Bütün sorgular parametreli (prepared) çalışır; dışarıdan gelen değer asla SQL metnine eklenmez.
const mysql = require('mysql2/promise');

let pool = null;
let ready = false;
let lastError = null;
const schemaInfo = { tables: new Set(), columns: new Map() };

function makePool(db) {
  return mysql.createPool({
    host: db.host,
    port: parseInt(db.port, 10) || 3306,
    user: db.user,
    password: db.password || '',
    database: db.database,
    charset: 'utf8mb4',
    waitForConnections: true,
    connectionLimit: 10,
    connectTimeout: 8000,
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: false,
    multipleStatements: false,
  });
}

// Bağlantıyı dener ve oyun tablolarını listeler; havuzu değiştirmez.
async function test(db) {
  let p;
  try {
    p = makePool(db);
    const [rows] = await p.query('SHOW TABLES');
    const tables = rows.map((r) => Object.values(r)[0]);
    const [[ver]] = await p.query('SELECT VERSION() AS v');
    return { ok: true, tables, version: ver.v };
  } catch (e) {
    return { ok: false, error: humanError(e) };
  } finally {
    if (p) p.end().catch(() => {});
  }
}

function humanError(e) {
  const code = e && e.code;
  const map = {
    ECONNREFUSED: 'Bağlantı reddedildi — MySQL bu adreste/portta dinlemiyor ya da firewall engelliyor.',
    ETIMEDOUT: 'Bağlantı zaman aşımına uğradı — IP/port yanlış ya da firewall engelliyor.',
    ENOTFOUND: 'Sunucu adresi bulunamadı.',
    ER_ACCESS_DENIED_ERROR: 'Kullanıcı adı veya şifre yanlış (ya da bu kullanıcının bu IP\'den bağlanma izni yok).',
    ER_BAD_DB_ERROR: 'Böyle bir veritabanı yok.',
    ER_DBACCESS_DENIED_ERROR: 'Bu kullanıcının bu veritabanına erişim izni yok.',
    ER_HOST_NOT_PRIVILEGED: 'Bu MySQL sunucusu panelin IP adresinden bağlantıya izin vermiyor.',
  };
  return (code && map[code]) || (e && e.message) || String(e);
}

async function connect(db) {
  const p = makePool(db);
  await p.query('SELECT 1');
  const old = pool;
  pool = p;
  if (old) old.end().catch(() => {});
  await detect();
  lastError = null;
  return true;
}

async function detect() {
  const [rows] = await pool.query(
    'SELECT TABLE_NAME AS t, COLUMN_NAME AS c, DATA_TYPE AS dt, COLUMN_TYPE AS ct FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, ORDINAL_POSITION'
  );
  schemaInfo.tables = new Set();
  schemaInfo.columns = new Map();
  for (const r of rows) {
    schemaInfo.tables.add(r.t);
    if (!schemaInfo.columns.has(r.t)) schemaInfo.columns.set(r.t, new Map());
    schemaInfo.columns.get(r.t).set(r.c, { type: r.dt, columnType: r.ct });
  }
}

function setReady(v) { ready = !!v; }
function isReady() { return ready && !!pool; }
function getError() { return lastError; }
function setError(e) { lastError = e ? humanError(e) : null; }

async function query(sql, params = []) {
  if (!pool) throw new Error('Veritabanı bağlantısı yok');
  const [rows] = await pool.query(sql, params);
  return rows;
}

async function one(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

async function scalar(sql, params = []) {
  const row = await one(sql, params);
  return row ? Object.values(row)[0] : null;
}

function hasTable(t) { return schemaInfo.tables.has(t); }
function hasCol(t, c) { const m = schemaInfo.columns.get(t); return !!(m && m.has(c)); }
function cols(t) { const m = schemaInfo.columns.get(t); return m ? [...m.keys()] : []; }
function colInfo(t, c) { const m = schemaInfo.columns.get(t); return m ? m.get(c) : null; }
function firstCol(t, candidates) { return candidates.find((c) => hasCol(t, c)) || null; }

// enum('0','1',...,'8') kolonundan en yüksek sayıyı çıkarır (seviye limitleri için).
function enumMax(t, c) {
  const info = colInfo(t, c);
  if (!info || !/^enum\(/i.test(info.columnType)) return null;
  const nums = [...info.columnType.matchAll(/'(-?\d+)'/g)].map((m) => parseInt(m[1], 10));
  return nums.length ? Math.max(...nums) : null;
}

// Kimlik sütunu ad farklılıkları (eski Altis sürümleri pid, yeniler playerid kullanır).
function pidCol() { return firstCol('players', ['playerid', 'pid']) || 'playerid'; }
function donatorCol() { return firstCol('players', ['donatorlvl', 'donorlevel', 'donatorlevel']); }

// Backtick ile güvenli tablo/kolon adı — SADECE sabit listelerden gelen adlar için kullanılır.
function id(name) {
  if (!/^[A-Za-z0-9_]+$/.test(name)) throw new Error('Geçersiz alan adı: ' + name);
  return '`' + name + '`';
}

function getPool() { return pool; }

module.exports = {
  test, connect, detect, query, one, scalar, setReady, isReady, getError, setError, humanError,
  hasTable, hasCol, cols, colInfo, firstCol, enumMax, pidCol, donatorCol, id, getPool,
};
