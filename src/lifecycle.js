'use strict';
// Veritabanını bağlayıp paneli ayağa kaldıran ortak adımlar (sunucu açılışı, kurulum, ayar değişikliği).
const config = require('./config');
const db = require('./db');
const schema = require('./schema');
const settings = require('./settings');
const rcon = require('./rcon/manager');
const watcher = require('./watcher');

async function initDb(dbcfg) {
  await db.connect(dbcfg);
  await schema.ensure();
  await settings.load();
  db.setReady(true);
  db.setError(null);
  rcon.applySettings();
  watcher.start();
  require('./scheduler').start();
}

let retryTimer = null;
async function connectLoop() {
  clearTimeout(retryTimer);
  try {
    await initDb(config.get().db);
    console.log('[db] veritabanına bağlanıldı:', config.get().db.host + '/' + config.get().db.database);
  } catch (e) {
    db.setReady(false);
    db.setError(e);
    console.error('[db] bağlanılamadı, 10 sn sonra tekrar denenecek:', db.humanError(e));
    retryTimer = setTimeout(connectLoop, 10000);
  }
}

module.exports = { initDb, connectLoop };
