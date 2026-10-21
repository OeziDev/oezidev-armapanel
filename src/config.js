'use strict';
// Panelin dosyada tuttuğu tek şey: veritabanı bağlantısı + gizli anahtarlar.
// Geri kalan bütün ayarlar veritabanında (panel_settings) durur ve panelden düzenlenir.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const CONFIG_DIR = process.env.ARMAPANEL_CONFIG_DIR || path.join(ROOT, 'config');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

let current = null;

function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex');
}

function defaults() {
  return {
    installed: false,
    port: 8080,
    host: '0.0.0.0',
    sessionSecret: randomToken(32),
    setupToken: randomToken(16),
    db: null,
  };
}

function load() {
  if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  let cfg = defaults();
  let dirty = !fs.existsSync(CONFIG_FILE);
  if (!dirty) {
    try {
      const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      cfg = Object.assign(cfg, raw);
      if (!cfg.sessionSecret) { cfg.sessionSecret = randomToken(32); dirty = true; }
      if (!cfg.installed && !cfg.setupToken) { cfg.setupToken = randomToken(16); dirty = true; }
    } catch (e) {
      console.error('[config] config.json okunamadı, yedeklenip yeniden oluşturuluyor:', e.message);
      try { fs.renameSync(CONFIG_FILE, CONFIG_FILE + '.bozuk-' + Date.now()); } catch (_) { /* yok say */ }
      dirty = true;
    }
  }
  if (process.env.PORT) cfg.port = parseInt(process.env.PORT, 10) || cfg.port;
  if (process.env.HOST) cfg.host = process.env.HOST;
  current = cfg;
  if (dirty) save();
  return current;
}

function save() {
  const tmp = CONFIG_FILE + '.tmp';
  const data = Object.assign({}, current);
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, CONFIG_FILE);
  try { fs.chmodSync(CONFIG_FILE, 0o600); } catch (_) { /* Windows vb. */ }
}

function get() {
  return current || load();
}

function update(patch) {
  Object.assign(get(), patch);
  save();
  return current;
}

module.exports = { load, get, update, save, randomToken, CONFIG_FILE, CONFIG_DIR, ROOT };
