'use strict';
// Panelin kendi tabloları. Hepsi "panel_" ön ekiyle oluşur; oyunun tablolarına dokunulmaz.
const db = require('./db');

const TABLES = [
  `CREATE TABLE IF NOT EXISTS panel_settings (
    k VARCHAR(64) NOT NULL PRIMARY KEY,
    v MEDIUMTEXT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS panel_staff (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    steamid VARCHAR(20) NOT NULL,
    name VARCHAR(64) NOT NULL DEFAULT '',
    avatar VARCHAR(255) NOT NULL DEFAULT '',
    is_super TINYINT(1) NOT NULL DEFAULT 0,
    perms TEXT NOT NULL,
    active TINYINT(1) NOT NULL DEFAULT 1,
    note VARCHAR(255) NOT NULL DEFAULT '',
    created_by VARCHAR(64) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_login DATETIME NULL,
    last_ip VARCHAR(64) NOT NULL DEFAULT '',
    UNIQUE KEY uq_steamid (steamid)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS panel_logs (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    staff_steamid VARCHAR(20) NOT NULL DEFAULT '',
    staff_name VARCHAR(64) NOT NULL DEFAULT '',
    action VARCHAR(48) NOT NULL,
    target VARCHAR(64) NOT NULL DEFAULT '',
    target_name VARCHAR(64) NOT NULL DEFAULT '',
    details TEXT NULL,
    ip VARCHAR(64) NOT NULL DEFAULT '',
    KEY ix_created (created_at),
    KEY ix_action (action),
    KEY ix_target (target),
    KEY ix_staff (staff_steamid)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS panel_notes (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    pid VARCHAR(64) NOT NULL,
    player_name VARCHAR(64) NOT NULL DEFAULT '',
    type TINYINT NOT NULL DEFAULT 1,
    text TEXT NOT NULL,
    staff_steamid VARCHAR(20) NOT NULL DEFAULT '',
    staff_name VARCHAR(64) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY ix_pid (pid)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS panel_pending (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    pid VARCHAR(64) NOT NULL,
    player_name VARCHAR(64) NOT NULL DEFAULT '',
    kind VARCHAR(32) NOT NULL,
    payload TEXT NOT NULL,
    summary VARCHAR(255) NOT NULL DEFAULT '',
    status VARCHAR(16) NOT NULL DEFAULT 'pending',
    result VARCHAR(255) NOT NULL DEFAULT '',
    staff_steamid VARCHAR(20) NOT NULL DEFAULT '',
    staff_name VARCHAR(64) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    done_at DATETIME NULL,
    KEY ix_status (status),
    KEY ix_pid (pid)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS panel_reimbursements (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    pid VARCHAR(64) NOT NULL,
    player_name VARCHAR(64) NOT NULL DEFAULT '',
    amount BIGINT NOT NULL DEFAULT 0,
    target VARCHAR(8) NOT NULL DEFAULT 'bank',
    reason VARCHAR(255) NOT NULL DEFAULT '',
    status VARCHAR(16) NOT NULL DEFAULT 'pending',
    pending_id INT NULL,
    staff_steamid VARCHAR(20) NOT NULL DEFAULT '',
    staff_name VARCHAR(64) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    paid_at DATETIME NULL,
    KEY ix_pid (pid),
    KEY ix_status (status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS panel_protected (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    steamid VARCHAR(20) NOT NULL DEFAULT '',
    guid VARCHAR(32) NOT NULL,
    name VARCHAR(64) NOT NULL DEFAULT '',
    note VARCHAR(255) NOT NULL DEFAULT '',
    created_by VARCHAR(64) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_guid (guid)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // Oyun logu: veritabanı değişikliklerinden ve RCON'dan çıkarılan oyuncu hareketleri
  `CREATE TABLE IF NOT EXISTS panel_gamelog (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    cat VARCHAR(12) NOT NULL,
    action VARCHAR(24) NOT NULL,
    pid VARCHAR(32) NOT NULL DEFAULT '',
    name VARCHAR(64) NOT NULL DEFAULT '',
    tpid VARCHAR(32) NOT NULL DEFAULT '',
    tname VARCHAR(64) NOT NULL DEFAULT '',
    amount BIGINT NULL,
    text VARCHAR(600) NOT NULL DEFAULT '',
    data TEXT NULL,
    flag TINYINT NOT NULL DEFAULT 0,
    by_panel VARCHAR(64) NOT NULL DEFAULT '',
    KEY ix_created (created_at),
    KEY ix_pid (pid, id),
    KEY ix_tpid (tpid, id),
    KEY ix_cat (cat, id),
    KEY ix_flag (flag, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // İzleyicinin son gördüğü satırlar (karşılaştırma için). Panel yeniden başlasa da kaldığı yerden devam eder.
  `CREATE TABLE IF NOT EXISTS panel_watch_rows (
    src VARCHAR(16) NOT NULL,
    k VARCHAR(64) NOT NULL,
    h CHAR(32) NOT NULL,
    rowdata MEDIUMTEXT NULL,
    PRIMARY KEY (src, k)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // Arma sunucusundaki log modülünün (DB_fnc_panelLog) yazdığı ham satırlar; panel okuyup oyun loguna çevirir
  `CREATE TABLE IF NOT EXISTS panel_serverlog (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    cat VARCHAR(32) NOT NULL DEFAULT '',
    line TEXT NOT NULL,
    sender VARCHAR(32) NOT NULL DEFAULT ''
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // Oyuncu geri alma (rollback) için sürümler: oyuncu değiştikçe yeni sürüm (sıkıştırılmış JSON)
  `CREATE TABLE IF NOT EXISTS panel_player_history (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    pid VARCHAR(32) NOT NULL,
    taken_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    hash CHAR(32) NOT NULL,
    data MEDIUMBLOB NOT NULL,
    KEY ix_pid (pid, id),
    KEY ix_taken (taken_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // Panelden atılan banların kanıtı ve geçmişi (oyunun bans tablosuna ek)
  `CREATE TABLE IF NOT EXISTS panel_ban_meta (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    ban_id INT NULL,
    pid VARCHAR(32) NOT NULL,
    player_name VARCHAR(64) NOT NULL DEFAULT '',
    ban_type VARCHAR(16) NOT NULL DEFAULT 'Ban',
    minutes INT NOT NULL DEFAULT 0,
    reason VARCHAR(255) NOT NULL DEFAULT '',
    evidence VARCHAR(500) NOT NULL DEFAULT '',
    be TINYINT NOT NULL DEFAULT 0,
    status VARCHAR(12) NOT NULL DEFAULT 'active',
    staff_steamid VARCHAR(20) NOT NULL DEFAULT '',
    staff_name VARCHAR(64) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ends_at DATETIME NULL,
    closed_at DATETIME NULL,
    closed_by VARCHAR(64) NOT NULL DEFAULT '',
    KEY ix_pid (pid),
    KEY ix_ban (ban_id),
    KEY ix_status (status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // Cihaz kimlikleri (görevdeki CihazLog): aynı cihazdan giren farklı Steam hesaplarını bulmak için
  `CREATE TABLE IF NOT EXISTS panel_devices (
    pid VARCHAR(32) NOT NULL,
    cid CHAR(32) NOT NULL,
    name VARCHAR(64) NOT NULL DEFAULT '',
    info VARCHAR(120) NOT NULL DEFAULT '',
    first_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    hits INT NOT NULL DEFAULT 1,
    PRIMARY KEY (pid, cid),
    KEY ix_cid (cid)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // Zamanlanmış oyun içi duyurular
  `CREATE TABLE IF NOT EXISTS panel_announcements (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    text VARCHAR(200) NOT NULL,
    interval_min INT NOT NULL DEFAULT 30,
    enabled TINYINT NOT NULL DEFAULT 1,
    last_sent BIGINT NOT NULL DEFAULT 0,
    created_by VARCHAR(64) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // Ekonomi geçmişi (15 dakikada bir)
  `CREATE TABLE IF NOT EXISTS panel_economy (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    cash BIGINT NOT NULL DEFAULT 0,
    bank BIGINT NOT NULL DEFAULT 0,
    gang_bank BIGINT NOT NULL DEFAULT 0,
    players INT NOT NULL DEFAULT 0,
    online INT NULL,
    KEY ix_at (at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS panel_sessions (
    sid VARCHAR(128) NOT NULL PRIMARY KEY,
    expires BIGINT NOT NULL,
    data MEDIUMTEXT NOT NULL,
    KEY ix_expires (expires)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

// Var olan tablolara sonradan eklenen sütunlar
const COLUMNS = [
  ['panel_gamelog', 'dir', 'TINYINT NOT NULL DEFAULT 0'],
  ['panel_gamelog', 'src', "VARCHAR(64) NOT NULL DEFAULT ''"],
  ['panel_gamelog', 'mirror', 'TINYINT NOT NULL DEFAULT 0'],
  ['panel_gamelog', 'msrc', "VARCHAR(64) NOT NULL DEFAULT ''"],
];

async function ensure() {
  for (const sql of TABLES) await db.query(sql);
  await db.detect();
  let changed = false;
  for (const [t, c, def] of COLUMNS) {
    if (db.hasTable(t) && !db.hasCol(t, c)) { await db.query(`ALTER TABLE ${db.id(t)} ADD COLUMN ${db.id(c)} ${def}`); changed = true; }
  }
  if (changed) await db.detect();
}

module.exports = { ensure };
