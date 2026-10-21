'use strict';
// RCON yöneticisi: tek kalıcı bağlantı, otomatik yeniden bağlanma, online oyuncu önbelleği,
// canlı konsol akışı ve "oyuncu online mı / az önce mi çıktı" takibi.
const { EventEmitter } = require('events');
const { BattlEyeClient } = require('./battleye');
const settings = require('../settings');
const steam = require('../steam');
const db = require('../db');

const BACKOFF = [5, 10, 20, 30, 60];
const CONSOLE_MAX = 1000;

class RconManager extends EventEmitter {
  constructor() {
    super();
    this.state = 'disabled'; // disabled | connecting | connected | error
    this.lastError = null;
    this.client = null;
    this.cfgKey = '';
    this.players = [];
    this.playersAt = 0;
    this.connectedAt = null;
    this.onlineGuids = new Set();
    this.offlineSince = new Map();
    this.guidMap = new Map(); // guid -> { pid, name }
    this.guidMapAt = 0;
    this.console = [];
    this.consoleSeq = 0;
    this.reconnectTimer = null;
    this.pollTimer = null;
    this.refreshSoonTimer = null;
    this.attempt = 0;
    this.stopped = false;
  }

  _cfg() {
    return {
      enabled: settings.rconConfigured(),
      host: settings.get('rcon_host'),
      port: settings.get('rcon_port'),
      password: settings.get('rcon_password'),
      poll: Math.max(5, settings.int('rcon_poll', 10)),
    };
  }

  // Ayarlar değiştiğinde çağrılır; gerekiyorsa bağlantıyı yeniler.
  applySettings() {
    const c = this._cfg();
    const key = [c.enabled, c.host, c.port, c.password, c.poll].join('|');
    if (key === this.cfgKey) return;
    this.cfgKey = key;
    this._teardown();
    this.attempt = 0;
    if (!c.enabled) {
      this.state = 'disabled';
      this.lastError = null;
      return;
    }
    this._connect();
  }

  _teardown() {
    clearTimeout(this.reconnectTimer);
    clearInterval(this.pollTimer);
    clearTimeout(this.refreshSoonTimer);
    if (this.client) {
      this.client.removeAllListeners();
      this.client.close();
      this.client = null;
    }
    this._setOffline();
  }

  _setOffline() {
    const now = Date.now();
    for (const g of this.onlineGuids) this.offlineSince.set(g, now);
    this.onlineGuids = new Set();
    this.players = [];
    this.connectedAt = null;
  }

  async _connect() {
    const c = this._cfg();
    if (!c.enabled) return;
    this.state = 'connecting';
    const client = new BattlEyeClient({ host: c.host, port: c.port, password: c.password });
    this.client = client;
    client.on('message', (m) => this._onMessage(m));
    client.on('close', (err) => {
      if (this.client !== client) return;
      this.client = null;
      this.state = 'error';
      this.lastError = err ? err.message : 'Bağlantı kapandı.';
      this._log('panel', 'RCON bağlantısı koptu: ' + this.lastError);
      this._setOffline();
      clearInterval(this.pollTimer);
      this._scheduleReconnect();
    });
    try {
      await client.connect();
      if (this.client !== client) return;
      this.state = 'connected';
      this.lastError = null;
      this.attempt = 0;
      this.connectedAt = Date.now();
      this._log('panel', 'RCON bağlantısı kuruldu (' + c.host + ':' + c.port + ').');
      await this.refreshGuidMap(true).catch(() => {});
      await this.refreshPlayers().catch(() => {});
      clearInterval(this.pollTimer);
      this.pollTimer = setInterval(() => this.refreshPlayers().catch(() => {}), c.poll * 1000);
    } catch (e) {
      if (this.client !== client) return;
      this.client = null;
      this.state = 'error';
      this.lastError = e.message;
      this._scheduleReconnect();
    }
  }

  _scheduleReconnect() {
    if (this.stopped) return;
    clearTimeout(this.reconnectTimer);
    const wait = BACKOFF[Math.min(this.attempt, BACKOFF.length - 1)];
    this.attempt++;
    this.reconnectTimer = setTimeout(() => this._connect(), wait * 1000);
  }

  reconnectNow() {
    this._teardown();
    this.attempt = 0;
    if (this._cfg().enabled) this._connect();
  }

  isConnected() {
    return this.state === 'connected' && this.client && this.client.connected;
  }

  async command(cmd) {
    if (!this.isConnected()) throw Object.assign(new Error(this.lastError ? 'Sunucuya bağlı değil: ' + this.lastError : 'Sunucuya (RCON) bağlı değil.'), { expose: true, status: 503 });
    return this.client.command(cmd);
  }

  // ── Online oyuncular ──
  static parsePlayers(text) {
    const out = [];
    const re = /^(\d+)\s+(\S+):(\d+)\s+(-?\d+)\s+([0-9a-fA-F]{32}|-)(?:\((OK|\?)\))?\s+(.*)$/;
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.trim();
      const m = re.exec(line);
      if (!m) continue;
      let name = m[7];
      let lobby = false;
      if (/\s\(Lobby\)$/.test(name)) { lobby = true; name = name.replace(/\s\(Lobby\)$/, ''); }
      out.push({
        slot: parseInt(m[1], 10),
        ip: m[2],
        ping: parseInt(m[4], 10),
        guid: m[5] === '-' ? '' : m[5].toLowerCase(),
        verified: m[6] === 'OK',
        name,
        lobby,
      });
    }
    return out;
  }

  static parseBans(text) {
    const out = [];
    let section = 'guid';
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.trim();
      if (/^GUID Bans/i.test(line)) { section = 'guid'; continue; }
      if (/^IP Bans/i.test(line)) { section = 'ip'; continue; }
      const m = /^(\d+)\s+(\S+)\s+(perm|-?\d+)\s*(.*)$/i.exec(line);
      if (!m) continue;
      if (section === 'guid' && !/^[0-9a-f]{32}$/i.test(m[2])) continue;
      out.push({ id: parseInt(m[1], 10), type: section, value: m[2], minutes: m[3].toLowerCase() === 'perm' ? null : parseInt(m[3], 10), reason: m[4] || '' });
    }
    return out;
  }

  async refreshPlayers() {
    if (!this.isConnected()) return this.players;
    const text = await this.command('players');
    const list = RconManager.parsePlayers(text);
    const now = Date.now();
    const newSet = new Set(list.map((p) => p.guid).filter(Boolean));
    for (const g of this.onlineGuids) if (!newSet.has(g)) this.offlineSince.set(g, now);
    for (const g of newSet) this.offlineSince.delete(g);
    for (const [g, t] of this.offlineSince) if (now - t > 6 * 3600 * 1000) this.offlineSince.delete(g);
    this.onlineGuids = newSet;
    if (list.some((p) => p.guid && !this.guidMap.has(p.guid))) await this.refreshGuidMap(false).catch(() => {});
    for (const p of list) {
      const hit = p.guid ? this.guidMap.get(p.guid) : null;
      p.pid = hit ? hit.pid : '';
      p.dbName = hit ? hit.name : '';
    }
    this.players = list;
    this.playersAt = now;
    this.emit('players', list);
    return list;
  }

  _refreshSoon() {
    clearTimeout(this.refreshSoonTimer);
    this.refreshSoonTimer = setTimeout(() => this.refreshPlayers().catch(() => {}), 1500);
  }

  // Veritabanındaki her oyuncunun BE GUID'ini hesaplayıp eşleştirme tablosu kurar.
  async refreshGuidMap(force) {
    if (!db.isReady() || !db.hasTable('players')) return;
    if (!force && Date.now() - this.guidMapAt < 30000) return;
    this.guidMapAt = Date.now();
    const pid = db.pidCol();
    const rows = await db.query(`SELECT ${db.id(pid)} AS pid, name FROM players`);
    const map = new Map();
    for (const r of rows) {
      const g = steam.guid(r.pid);
      if (g) map.set(g, { pid: String(r.pid), name: r.name });
    }
    this.guidMap = map;
  }

  findOnline(steamid) {
    const g = steam.guid(steamid);
    if (!g) return null;
    return this.players.find((p) => p.guid === g) || null;
  }

  // online | leaving (az önce çıktı, sunucu hâlâ kaydediyor olabilir) | offline | unknown
  playerStatus(steamid) {
    if (!this._cfg().enabled) return 'unknown';
    if (!this.isConnected() || !this.playersAt) return 'unknown';
    const g = steam.guid(steamid);
    if (!g) return 'unknown';
    if (this.onlineGuids.has(g)) return 'online';
    const since = this.offlineSince.get(g);
    const wait = Math.max(0, settings.int('offline_wait', 2)) * 60 * 1000;
    if (since && Date.now() - since < wait) return 'leaving';
    return 'offline';
  }

  // ── Konsol ──
  _classify(text) {
    if (/^\((Global|Side|Command|Group|Vehicle|Direct|System|Unknown)\)/i.test(text)) return 'chat';
    if (/^RCon admin/i.test(text)) return 'rcon';
    if (/disconnected$/i.test(text)) return 'leave';
    if (/connected$/i.test(text)) return 'join';
    if (/kicked|banned/i.test(text)) return 'kick';
    if (/Verified GUID/i.test(text)) return 'guid';
    return 'be';
  }

  _onMessage(text) {
    const type = this._classify(text);
    this._log(type, text);
    if (type === 'join' || type === 'leave' || type === 'kick' || type === 'guid') this._refreshSoon();
  }

  _log(type, text) {
    this.consoleSeq++;
    const entry = { id: this.consoleSeq, t: Date.now(), type, text: String(text) };
    this.console.push(entry);
    if (this.console.length > CONSOLE_MAX) this.console.splice(0, this.console.length - CONSOLE_MAX);
    this.emit('console');
    this.emit('line', entry);
  }

  logPanel(text) { this._log('panel', text); }

  consoleAfter(id) {
    const n = parseInt(id, 10) || 0;
    return this.console.filter((e) => e.id > n).slice(-300);
  }

  status() {
    return {
      state: this.state,
      error: this.lastError,
      configured: this._cfg().enabled,
      connectedAt: this.connectedAt,
      playersAt: this.playersAt,
      count: this.players.length,
    };
  }

  // ── Komutlar ──
  sanitize(text, max = 200) {
    return String(text || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
  }

  async say(target, message) {
    const t = target === -1 || target === '-1' ? -1 : parseInt(target, 10);
    if (!Number.isInteger(t)) throw new Error('Geçersiz oyuncu.');
    const msg = this.sanitize(message);
    if (!msg) throw new Error('Mesaj boş olamaz.');
    return this.command(`say ${t} ${msg}`);
  }

  async kick(slot, reason) {
    const s = parseInt(slot, 10);
    if (!Number.isInteger(s) || s < 0) throw new Error('Geçersiz oyuncu numarası.');
    const r = await this.command(`kick ${s} ${this.sanitize(reason, 120) || 'Admin Kick'}`);
    this._refreshSoon();
    return r;
  }

  async banOnline(slot, minutes, reason) {
    const s = parseInt(slot, 10);
    const m = Math.max(0, parseInt(minutes, 10) || 0);
    if (!Number.isInteger(s) || s < 0) throw new Error('Geçersiz oyuncu numarası.');
    const r = await this.command(`ban ${s} ${m} ${this.sanitize(reason, 120) || 'Admin Ban'}`);
    this._refreshSoon();
    return r;
  }

  async addBan(guid, minutes, reason) {
    const g = String(guid || '').toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(g)) throw new Error('Geçersiz BattlEye GUID.');
    const m = Math.max(0, parseInt(minutes, 10) || 0);
    return this.command(`addBan ${g} ${m} ${this.sanitize(reason, 120) || 'Admin Ban'}`);
  }

  async removeBan(id) {
    const n = parseInt(id, 10);
    if (!Number.isInteger(n) || n < 0) throw new Error('Geçersiz ban numarası.');
    return this.command(`removeBan ${n}`);
  }

  async bans() {
    return RconManager.parseBans(await this.command('bans'));
  }

  stop() {
    this.stopped = true;
    this._teardown();
  }
}

module.exports = new RconManager();
module.exports.RconManager = RconManager;
