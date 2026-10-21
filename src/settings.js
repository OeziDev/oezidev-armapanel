'use strict';
// Panelden düzenlenen bütün ayarlar (panel_settings tablosu). Bellekte önbelleklenir.
const db = require('./db');
const crypto = require('crypto');

const MODULES = {
  vehicles: 'Araçlar',
  gangs: 'Çeteler',
  houses: 'Evler',
  wanted: 'Arananlar',
  borsa: 'Borsa',
  bans: 'Oyun İçi Banlar',
  notes: 'Notlar',
  reimburse: 'Tazminatlar',
  protected: 'Koruma Listesi',
  steam: 'Steam / GUID Listesi',
  adminstats: 'Admin İstatistikleri',
  console: 'Canlı Konsol',
  gamelog: 'Oyun Logu ve Ekonomi',
};

// Oyun logu kategorileri (ayarlardan tek tek kapatılabilir)
const GAMELOG_CATS = {
  para: 'Para',
  ticaret: 'Ticaret & Meslek',
  arac: 'Araç',
  ev: 'Ev & Depo',
  esya: 'Eşya Hareketi',
  lisans: 'Lisans & Rütbe',
  cete: 'Çete',
  suc: 'Suç & Soygun',
  olum: 'Ölüm & Revive',
  hile: 'Hile & Bug',
  admin: 'Oyun İçi Admin',
  ekipman: 'Ekipman',
  oturum: 'Giriş / Çıkış',
  chat: 'Chat',
  borsa: 'Borsa',
  polis: 'Polis & Medic',
};

const DEFAULTS = {
  panel_name: 'ArmaPanel',
  panel_subtitle: 'Admin Panel',
  base_url: '',
  currency: '₺',
  rcon_host: '',
  rcon_port: '',
  rcon_password: '',
  rcon_enabled: '0',
  rcon_poll: '10',
  max_cop: '7',
  max_medic: '5',
  max_admin: '5',
  max_donator: '5',
  online_mode: 'queue', // queue | block | off
  offline_wait: '2',
  steam_api_key: '',
  api_enabled: '0',
  api_key: '',
  modules: JSON.stringify(Object.fromEntries(Object.keys(MODULES).map((k) => [k, true]))),
  gamelog_interval: '30',
  gamelog_days: '60',
  gamelog_alarm_money: '1000000',
  gamelog_transfer_min: '10000',
  gamelog_multi_ip: '1',
  gamelog_ip_whitelist: '',
  device_alarm: '1',
  device_ban_action: 'alarm',
  gamelog_flow_backfill: '0',
  gamelog_cats: JSON.stringify(Object.fromEntries(Object.keys(GAMELOG_CATS).map((k) => [k, true]))),
  discord_webhook: '',
  discord_alarms: '1',
  snapshot_hour: '5',
  snapshot_days: '14',
  backup_enabled: '1',
  backup_hour: '5',
  backup_keep: '7',
  sched_last_snapshot: '',
  sched_last_backup: '',
};

// Gizli ayarlar: sayfaya asla geri yazılmaz.
const SECRET_KEYS = new Set(['rcon_password', 'steam_api_key', 'discord_webhook']);

const cache = new Map(Object.entries(DEFAULTS));

async function load() {
  const rows = await db.query('SELECT k, v FROM panel_settings');
  for (const [k, v] of Object.entries(DEFAULTS)) cache.set(k, v);
  for (const r of rows) cache.set(r.k, r.v);
  if (!cache.get('api_key')) await set('api_key', crypto.randomBytes(24).toString('hex'));
}

function get(k) {
  return cache.has(k) ? cache.get(k) : DEFAULTS[k];
}

function int(k, def = 0) {
  const n = parseInt(get(k), 10);
  return Number.isFinite(n) ? n : def;
}

function bool(k) {
  const v = get(k);
  return v === '1' || v === 'true' || v === true;
}

async function set(k, v) {
  const val = v === undefined || v === null ? '' : String(v);
  await db.query('INSERT INTO panel_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [k, val]);
  cache.set(k, val);
}

async function setMany(obj) {
  for (const [k, v] of Object.entries(obj)) await set(k, v);
}

function modules() {
  let m = {};
  try { m = JSON.parse(get('modules') || '{}'); } catch (_) { m = {}; }
  const out = {};
  for (const k of Object.keys(MODULES)) out[k] = m[k] !== false;
  return out;
}

// Modül açık mı VE gerekli oyun tablosu var mı?
function moduleOn(name) {
  const m = modules();
  if (m[name] === false) return false;
  const needs = {
    vehicles: 'vehicles', gangs: 'gangs', houses: 'houses', wanted: 'wanted', borsa: 'borsa',
    bans: 'bans', adminstats: 'admin',
  };
  if (needs[name] && !db.hasTable(needs[name])) return false;
  if (name === 'console' && !rconConfigured()) return false;
  return true;
}

function rconConfigured() {
  return bool('rcon_enabled') && !!get('rcon_host') && !!get('rcon_port') && !!get('rcon_password');
}

// Seviye limitlerini veritabanındaki enum tanımlarından otomatik bulur.
function detectLevels() {
  const out = {};
  const cop = db.enumMax('players', 'coplevel');
  const med = db.enumMax('players', 'mediclevel');
  const adm = db.enumMax('players', 'adminlevel');
  const donCol = db.donatorCol();
  const don = donCol ? db.enumMax('players', donCol) : null;
  if (cop !== null) out.max_cop = cop;
  if (med !== null) out.max_medic = med;
  if (adm !== null) out.max_admin = adm;
  if (don !== null) out.max_donator = don;
  return out;
}

function publicView() {
  const out = {};
  for (const k of Object.keys(DEFAULTS)) {
    out[k] = SECRET_KEYS.has(k) ? '' : get(k);
  }
  out.has_rcon_password = !!get('rcon_password');
  out.has_steam_api_key = !!get('steam_api_key');
  out.has_discord_webhook = !!get('discord_webhook');
  return out;
}

function gamelogCats() {
  let m = {};
  try { m = JSON.parse(get('gamelog_cats') || '{}'); } catch (_) { m = {}; }
  const out = {};
  for (const k of Object.keys(GAMELOG_CATS)) out[k] = m[k] !== false;
  return out;
}

module.exports = {
  MODULES, GAMELOG_CATS, gamelogCats, DEFAULTS, load, get, int, bool, set, setMany, modules, moduleOn, rconConfigured, detectLevels, publicView,
};
