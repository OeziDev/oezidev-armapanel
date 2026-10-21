'use strict';
// Eski PHP panelinin (AdminPanel / ArmaTürk) verilerini yeni panele aktarır.
// Eski tablolara dokunmaz, sadece okur. Bir kez çalışır.
const db = require('./db');
const settings = require('./settings');
const steam = require('./steam');
const permissions = require('./permissions');

const PERM_MAP = {
  Players: ['players.view'],
  Vehicles: ['vehicles.view', 'vehicles.edit'], vehicles: ['vehicles.view', 'vehicles.edit'],
  Houses: ['houses.view', 'houses.edit'], housing: ['houses.view', 'houses.edit'],
  Gangs: ['gangs.view', 'gangs.edit'], gangs: ['gangs.view', 'gangs.edit'],
  Logs: ['logs.view'], logs: ['logs.view'],
  Bans: ['bans.view', 'bans.edit', 'rcon.ban', 'rcon.view'], ban: ['rcon.ban', 'rcon.view'], unban: ['rcon.ban'],
  Wanted: ['wanted.view', 'wanted.edit'],
  Borsa: ['borsa.view'],
  Whitelist: ['protected.manage'],
  Staff: ['staff.manage'],
  Notes: ['notes.view', 'notes.add'], notes: ['notes.view', 'notes.add'],
  Reimbursements: ['reimburse.view'],
  money: ['players.money', 'reimburse.view', 'reimburse.add'],
  kick: ['rcon.kick', 'rcon.view'],
  globalMessage: ['rcon.message', 'rcon.view'],
  restartServer: ['rcon.restart', 'rcon.view'],
  stopServer: ['rcon.shutdown', 'rcon.view'],
  steamView: ['steam.view'],
  editPlayer: ['players.licenses', 'players.blacklist', 'players.gear'],
  cop: ['players.cop'],
  medic: ['players.medic'],
  donateLvl: ['players.donator'],
  'IG-Admin': ['players.admin'],
};

function parseOldPerms(str) {
  const out = {};
  for (const m of String(str || '').matchAll(/`?([A-Za-z-]+)`?\s*,\s*([01])/g)) out[m[1]] = m[2] === '1';
  return out;
}

async function available() {
  if (settings.get('legacy_imported') === '1') return null;
  const res = {};
  if (db.hasTable('users') && db.hasCol('users', 'steamid') && db.hasCol('users', 'permissions')) {
    res.staff = await db.scalar("SELECT COUNT(*) FROM users WHERE steamid REGEXP '^7656119[0-9]{10}$'");
  }
  if (db.hasTable('log') && db.hasCol('log', 'action') && db.hasCol('log', 'user')) res.logs = await db.scalar('SELECT COUNT(*) FROM log');
  if (db.hasTable('notes') && db.hasCol('notes', 'note_text')) res.notes = await db.scalar('SELECT COUNT(*) FROM notes');
  if (db.hasTable('reimbursement_log') && db.hasCol('reimbursement_log', 'comp')) res.reimbursements = await db.scalar('SELECT COUNT(*) FROM reimbursement_log');
  if (db.hasTable('whitelist') && db.hasCol('whitelist', 'guid')) res.protected = await db.scalar('SELECT COUNT(*) FROM whitelist');
  const total = Object.values(res).reduce((a, b) => a + Number(b || 0), 0);
  return total > 0 ? res : null;
}

async function run(createdBy) {
  const done = { staff: 0, logs: 0, notes: 0, reimbursements: 0, protected: 0 };
  const pidc = db.id(db.pidCol());

  if (db.hasTable('users') && db.hasCol('users', 'steamid') && db.hasCol('users', 'permissions')) {
    const nameCol = db.hasCol('users', 'displayname') ? 'displayname' : (db.hasCol('users', 'username') ? 'username' : null);
    const rows = await db.query(`SELECT steamid, permissions${nameCol ? ', ' + db.id(nameCol) + ' AS name' : ''} FROM users`);
    for (const r of rows) {
      if (!steam.isSteamId(r.steamid)) continue;
      const old = parseOldPerms(r.permissions);
      const list = [];
      for (const [k, on] of Object.entries(old)) if (on && PERM_MAP[k]) list.push(...PERM_MAP[k]);
      const res = await db.query(
        'INSERT IGNORE INTO panel_staff (steamid, name, is_super, perms, created_by, note) VALUES (?,?,?,?,?,?)',
        [r.steamid, String(r.name || '').slice(0, 64), old.superUser ? 1 : 0, permissions.serialize(list), createdBy, 'Eski panelden aktarıldı']
      );
      done.staff += res.affectedRows;
    }
  }

  if (db.hasTable('log') && db.hasCol('log', 'action') && db.hasCol('log', 'user')) {
    const dateCol = db.hasCol('log', 'date_time') ? 'date_time' : null;
    const r = await db.query(
      `INSERT INTO panel_logs (created_at, staff_name, action, details) SELECT ${dateCol ? 'IFNULL(`date_time`, NOW())' : 'NOW()'}, LEFT(IFNULL(\`user\`,''),64), 'legacy', \`action\` FROM log`
    );
    done.logs = r.affectedRows;
  }

  if (db.hasTable('notes') && db.hasCol('notes', 'note_text') && db.hasTable('players')) {
    const rows = await db.query(`SELECT n.*, p.${pidc} AS pid, p.name AS pname FROM notes n LEFT JOIN players p ON p.uid = n.uid`);
    for (const n of rows) {
      const pid = n.pid ? String(n.pid) : String(n.uid || '');
      if (!pid) continue;
      const text = String(n.note_text || '').replace(/^"|"$/g, '');
      await db.query(
        'INSERT INTO panel_notes (pid, player_name, type, text, staff_name, created_at) VALUES (?,?,?,?,?,IFNULL(?,NOW()))',
        [pid, String(n.pname || n.name || '').slice(0, 64), parseInt(n.warning, 10) || 1, text, String(n.staff_name || '').slice(0, 64), n.note_updated || null]
      );
      done.notes++;
    }
  }

  if (db.hasTable('reimbursement_log') && db.hasCol('reimbursement_log', 'comp')) {
    const rows = await db.query(`SELECT r.*, p.name AS pname FROM reimbursement_log r ${db.hasTable('players') ? `LEFT JOIN players p ON p.${pidc} = r.playerid` : ''}`);
    for (const r of rows) {
      await db.query(
        "INSERT INTO panel_reimbursements (pid, player_name, amount, target, reason, status, staff_name, created_at) VALUES (?,?,?,?,?,'legacy',?,IFNULL(?,NOW()))",
        [String(r.playerid || ''), String(r.pname || '').slice(0, 64), parseInt(r.comp, 10) || 0, 'bank', String(r.reason || '').slice(0, 255), String(r.staff_name || '').slice(0, 64), r.timestamp || null]
      );
      done.reimbursements++;
    }
  }

  if (db.hasTable('whitelist') && db.hasCol('whitelist', 'guid')) {
    const rows = await db.query('SELECT * FROM whitelist');
    for (const w of rows) {
      const sid = steam.isSteamId(w.uid) ? String(w.uid) : '';
      const g = /^[0-9a-f]{32}$/i.test(String(w.guid || '')) ? String(w.guid).toLowerCase() : steam.guid(sid);
      if (!g) continue;
      const r = await db.query('INSERT IGNORE INTO panel_protected (steamid, guid, name, note, created_by) VALUES (?,?,?,?,?)', [sid, g, String(w.user || '').slice(0, 64), 'Eski whitelist', createdBy]);
      done.protected += r.affectedRows;
    }
  }

  await settings.set('legacy_imported', '1');
  return done;
}

module.exports = { available, run, parseOldPerms, PERM_MAP };
