'use strict';
// Steam ile giriş. Kurulumun son adımında ilk giren kişi süper admin olur.
const express = require('express');
const config = require('../config');
const db = require('../db');
const settings = require('../settings');
const steam = require('../steam');
const audit = require('../audit');
const legacy = require('../legacy');
const permissions = require('../permissions');
const mw = require('../middleware');

const router = express.Router();
const limiter = mw.rateLimit({ windowMs: 5 * 60 * 1000, max: 40, message: 'Çok fazla giriş denemesi. Birkaç dakika sonra tekrar deneyin.' });

router.get('/login', (req, res) => {
  if (req.staff) return res.redirect('/');
  const error = req.session.loginError || null;
  req.session.loginError = null;
  res.render('pages/login', { title: 'Giriş', error });
});

router.get('/auth/steam', limiter, mw.wrap(async (req, res) => {
  if (!config.get().installed) {
    if (!(req.session.setupOk && db.isReady() && req.session.setupPanel)) return res.redirect('/setup');
    req.session.setupClaim = true;
    // Kurulumu yapan kişinin tarayıcıdaki adresi panelin kalıcı adresi olur.
    if (!mw.baseUrl()) await settings.set('base_url', mw.requestBaseUrl(req));
  }
  const base = mw.baseUrl();
  if (!base) {
    return res.status(500).render('pages/error', { title: 'Ayar eksik', code: 500, message: 'Panel adresi ayarlanmamış. Sunucuda şunu çalıştırın: node src/cli.js set-url https://panel-adresiniz' });
  }
  res.redirect(steam.authUrl(base));
}));

function regenerate(req) {
  const keep = { setupImport: req.session.setupImport };
  return new Promise((resolve, reject) => req.session.regenerate((e) => {
    if (e) return reject(e);
    Object.assign(req.session, keep);
    resolve();
  }));
}

async function refreshProfile(staffId, steamid) {
  const p = await steam.profile(steamid, settings.get('steam_api_key'));
  if (p) await db.query('UPDATE panel_staff SET avatar=?, name=IF(name=\'\', ?, name) WHERE id=?', [p.avatar, p.name, staffId]);
  return p;
}

router.get('/auth/steam/return', limiter, mw.wrap(async (req, res) => {
  let steamid;
  try {
    const base = mw.baseUrl();
    if (!base) throw new Error('Panel adresi ayarlanmamış (node src/cli.js set-url ...).');
    steamid = await steam.verify(req.query, base);
  } catch (e) {
    req.session.loginError = e.message;
    return res.redirect(config.get().installed ? '/login' : '/setup');
  }

  // ── Kurulumun son adımı: ilk süper admin ──
  if (!config.get().installed) {
    if (!req.session.setupClaim || !req.session.setupOk || !db.isReady()) return res.redirect('/setup');
    const p = await steam.profile(steamid, settings.get('steam_api_key'));
    let name = p ? p.name : '';
    if (!name && db.hasTable('players')) {
      const pl = await db.one(`SELECT name FROM players WHERE ${db.id(db.pidCol())}=? LIMIT 1`, [steamid]);
      if (pl) name = pl.name;
    }
    if (!name) name = 'Süper Admin';
    await db.query(
      `INSERT INTO panel_staff (steamid, name, avatar, is_super, perms, active, created_by, note)
       VALUES (?,?,?,1,?,1,'kurulum','Kurulumda oluşturuldu')
       ON DUPLICATE KEY UPDATE is_super=1, active=1`,
      [steamid, name.slice(0, 64), p ? p.avatar : '', permissions.serialize([])]
    );
    const me = await db.one('SELECT * FROM panel_staff WHERE steamid=?', [steamid]);
    const doImport = req.session.setupImport;
    await regenerate(req);
    req.session.staffId = me.id;
    req.session.staffSteam = me.steamid;
    req.staff = me;
    let imported = null;
    if (doImport) {
      try { imported = await legacy.run(name); } catch (e) { console.error('[aktarım]', e); }
    }
    config.update({ installed: true, setupToken: null });
    await audit.log(req, 'setup.complete', { details: 'Kurulum tamamlandı, süper admin: ' + name + ' (' + steamid + ')' });
    if (imported) {
      await audit.log(req, 'legacy.import', { details: `Eski panelden aktarıldı: ${imported.staff} personel, ${imported.logs} log, ${imported.notes} not, ${imported.reimbursements} tazminat, ${imported.protected} koruma kaydı` });
      mw.flash(req, 'success', `Eski panelden aktarıldı: ${imported.staff} personel, ${imported.logs} log, ${imported.notes} not, ${imported.reimbursements} tazminat, ${imported.protected} koruma kaydı.`);
    }
    mw.flash(req, 'success', 'Kurulum tamamlandı! Hoş geldin ' + name + '. Bütün ayarlar artık Ayarlar sayfasında.');
    await db.query('UPDATE panel_staff SET last_login=NOW(), last_ip=? WHERE id=?', [String(req.ip).slice(0, 64), me.id]);
    return res.redirect('/');
  }

  // ── Normal giriş ──
  const row = await db.one('SELECT * FROM panel_staff WHERE steamid=?', [steamid]);
  if (!row || !row.active) {
    req.session.loginError = row
      ? 'Hesabınız askıya alınmış. Bir süper admin ile iletişime geçin.'
      : `Bu Steam hesabının panel yetkisi yok. Steam ID'nizi bir süper admine iletin: ${steamid}`;
    return res.redirect('/login');
  }
  await regenerate(req);
  req.session.staffId = row.id;
  req.session.staffSteam = row.steamid;
  req.staff = row;
  await db.query('UPDATE panel_staff SET last_login=NOW(), last_ip=? WHERE id=?', [String(req.ip).slice(0, 64), row.id]);
  await audit.log(req, 'login');
  refreshProfile(row.id, steamid).catch(() => {});
  res.redirect('/');
}));

router.post('/logout', mw.wrap(async (req, res) => {
  if (req.staff) await audit.log(req, 'logout');
  req.session.destroy(() => res.redirect('/login'));
}));

module.exports = router;
