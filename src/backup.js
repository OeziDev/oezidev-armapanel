'use strict';
// Veritabanı yedeği: bütün tablolar .sql.gz dosyasına (mysqldump gerekmez). Dosyalar config/backups klasöründe.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const db = require('./db');
const config = require('./config');
const settings = require('./settings');

const DIR = path.join(config.CONFIG_DIR || path.join(config.ROOT, 'config'), 'backups');
const SKIP = new Set(['panel_sessions', 'panel_serverlog', 'panel_watch_rows']);
const NAME_RE = /^armapanel-\d{8}-\d{6}\.sql\.gz$/;

function ensureDir() { if (!fs.existsSync(DIR)) fs.mkdirSync(DIR, { recursive: true, mode: 0o700 }); }

function list() {
  ensureDir();
  return fs.readdirSync(DIR).filter((f) => NAME_RE.test(f)).map((f) => {
    const st = fs.statSync(path.join(DIR, f));
    return { name: f, size: st.size, at: st.mtimeMs };
  }).sort((a, b) => b.at - a.at);
}

function filePath(name) {
  if (!NAME_RE.test(String(name))) return null;
  const p = path.join(DIR, name);
  return fs.existsSync(p) ? p : null;
}

let running = false;
async function create() {
  if (running) return { ok: false, error: 'Yedek zaten alınıyor.' };
  running = true;
  ensureDir();
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const name = `armapanel-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.sql.gz`;
  const tmp = path.join(DIR, name + '.part');
  const gz = zlib.createGzip({ level: 6 });
  const out = fs.createWriteStream(tmp, { mode: 0o600 });
  gz.pipe(out);
  const write = (s) => new Promise((resolve) => { if (gz.write(s)) resolve(); else gz.once('drain', resolve); });
  const t0 = Date.now();
  let conn = null;
  let rowsTotal = 0;
  try {
    conn = await db.getPool().getConnection();
    const q = async (sql, p) => (await conn.query(sql, p))[0];
    const dbName = (await q('SELECT DATABASE() AS d'))[0].d;
    await write(`-- ArmaPanel veritabanı yedeği\n-- Veritabanı: ${dbName}\n-- Tarih: ${d.toISOString()}\n-- Geri yükleme: gunzip < ${name} | mysql -u KULLANICI -p ${dbName}\n\nSET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS=0;\nSET SQL_MODE='NO_AUTO_VALUE_ON_ZERO';\nSET UNIQUE_CHECKS=0;\n\n`);
    const tables = (await q("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'")).map((r) => Object.values(r)[0]).filter((t) => !SKIP.has(t));
    for (const t of tables) {
      const create = (await q(`SHOW CREATE TABLE ${db.id(t)}`))[0]['Create Table'];
      await write(`DROP TABLE IF EXISTS ${db.id(t)};\n${create};\n\n`);
      // Satırları parça parça oku (büyük tablolarda belleği şişirmez)
      let offset = 0;
      for (;;) {
        const rows = await q(`SELECT * FROM ${db.id(t)} LIMIT 1000 OFFSET ${offset}`);
        if (!rows.length) break;
        offset += rows.length;
        rowsTotal += rows.length;
        const cols = Object.keys(rows[0]).map((c) => db.id(c)).join(', ');
        for (let i = 0; i < rows.length; i += 200) {
          const vals = rows.slice(i, i + 200).map((r) => '(' + Object.values(r).map((v) => conn.escape(v)).join(',') + ')').join(',\n');
          await write(`INSERT INTO ${db.id(t)} (${cols}) VALUES\n${vals};\n`);
        }
        if (rows.length < 1000) break;
      }
      await write('\n');
    }
    await write('SET FOREIGN_KEY_CHECKS=1;\n');
    await new Promise((resolve, reject) => { out.on('finish', resolve); out.on('error', reject); gz.end(); });
    fs.renameSync(tmp, path.join(DIR, name));
    // Eski yedekleri sil
    const keep = Math.max(1, settings.int('backup_keep', 7));
    for (const f of list().slice(keep)) { try { fs.unlinkSync(path.join(DIR, f.name)); } catch (_) { /* yok */ } }
    return { ok: true, name, rows: rowsTotal, size: fs.statSync(path.join(DIR, name)).size, ms: Date.now() - t0 };
  } catch (e) {
    gz.destroy();
    out.destroy();
    try { fs.unlinkSync(tmp); } catch (_) { /* yok */ }
    return { ok: false, error: e.message };
  } finally {
    if (conn) conn.release();
    running = false;
  }
}

function remove(name) {
  const p = filePath(name);
  if (!p) return false;
  fs.unlinkSync(p);
  return true;
}

module.exports = { DIR, list, filePath, create, remove };
