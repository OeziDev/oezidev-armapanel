'use strict';
// Komut satırı yardımcıları (sunucuda çalıştırılır):
//   node src/cli.js setup-url              → kurulum bağlantısını gösterir
//   node src/cli.js add-admin <steam64id>  → bir Steam hesabını süper admin yapar (kilitlenince kurtarma)
//   node src/cli.js set-port <port>        → panel portunu değiştirir (sonra: pm2 restart armapanel)
const os = require('os');
const config = require('./config');

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  const cfg = config.load();

  if (cmd === 'setup-url') {
    if (cfg.installed) { console.log('Kurulum zaten tamamlanmış.'); return; }
    const ips = [];
    for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) ips.push(a.address);
    console.log(`http://localhost:${cfg.port}/setup?token=${cfg.setupToken}`);
    for (const ip of ips) console.log(`http://${ip}:${cfg.port}/setup?token=${cfg.setupToken}`);
    return;
  }

  if (cmd === 'set-port') {
    const p = parseInt(arg, 10);
    if (!(p > 0 && p < 65536)) throw new Error('Geçersiz port.');
    config.update({ port: p });
    console.log('Port ' + p + ' olarak ayarlandı. Uygulamak için: pm2 restart armapanel');
    return;
  }

  if (cmd === 'set-url') {
    const url = String(arg || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+(:\d+)?$/i.test(url)) throw new Error('Kullanım: node src/cli.js set-url https://panel.siteadi.com');
    if (!cfg.db) throw new Error('Önce kurulum sihirbazında veritabanı ayarlanmalı.');
    const db = require('./db');
    const schema = require('./schema');
    await db.connect(cfg.db);
    await schema.ensure();
    await db.query('INSERT INTO panel_settings (k, v) VALUES (\'base_url\', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [url]);
    console.log('Panel adresi: ' + url + '  — uygulamak için: pm2 restart armapanel');
    process.exit(0);
  }

  if (cmd === 'add-admin') {
    if (!/^7656119\d{10}$/.test(String(arg || ''))) throw new Error('Kullanım: node src/cli.js add-admin 7656119XXXXXXXXXX');
    if (!cfg.db) throw new Error('Önce kurulum sihirbazında veritabanı ayarlanmalı.');
    const db = require('./db');
    const schema = require('./schema');
    await db.connect(cfg.db);
    await schema.ensure();
    await db.query(
      "INSERT INTO panel_staff (steamid, name, is_super, perms, active, created_by, note) VALUES (?, 'Süper Admin', 1, '[]', 1, 'cli', 'Komut satırından eklendi') ON DUPLICATE KEY UPDATE is_super=1, active=1",
      [arg]
    );
    console.log(arg + ' artık süper admin. Steam ile giriş yapabilir.');
    process.exit(0);
  }

  console.log('Komutlar:\n  node src/cli.js setup-url\n  node src/cli.js add-admin <steam64id>\n  node src/cli.js set-url <https://panel-adresi>\n  node src/cli.js set-port <port>');
}

main().catch((e) => { console.error('Hata:', e.message); process.exit(1); });
