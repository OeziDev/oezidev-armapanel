'use strict';
// BattlEye RCON protokolü (v2) — UDP istemcisi.
// Paket: 'B''E' + CRC32(LE) + 0xFF + tip + veri
//   0x00 giriş, 0x01 komut (sıra no + komut), 0x02 sunucu mesajı (sıra no + metin, onaylanmalı)
const dgram = require('dgram');
const dns = require('dns').promises;
const net = require('net');
const { EventEmitter } = require('events');

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function buildPacket(payload) {
  const body = Buffer.concat([Buffer.from([0xff]), payload]);
  const head = Buffer.alloc(6);
  head[0] = 0x42; // B
  head[1] = 0x45; // E
  head.writeUInt32LE(crc32(body), 2);
  return Buffer.concat([head, body]);
}

function humanize(e) {
  const map = {
    ECONNREFUSED: 'Sunucu bağlantıyı reddetti — Arma sunucusu kapalı ya da RCON portu yanlış.',
    EHOSTUNREACH: 'Sunucuya ulaşılamıyor (IP yanlış ya da ağ kapalı).',
    ENETUNREACH: 'Ağa ulaşılamıyor.',
  };
  return new Error((e && map[e.code]) || (e && e.message) || String(e));
}

class BattlEyeClient extends EventEmitter {
  constructor({ host, port, password, timeout = 4000 }) {
    super();
    this.host = host;
    this.port = parseInt(port, 10);
    this.password = String(password || '');
    this.timeout = timeout;
    this.sock = null;
    this.connected = false;
    this.closed = false;
    this.seq = 0;
    this.pending = new Map();
    this.recentMsgs = new Map();
    this.lastSent = 0;
    this.lastRecv = 0;
    this.timers = [];
  }

  async connect() {
    if (!this.host || !this.port) throw new Error('RCON adresi/portu girilmemiş.');
    let address = this.host;
    let family = net.isIP(this.host);
    if (!family) {
      try {
        const r = await dns.lookup(this.host);
        address = r.address;
        family = r.family;
      } catch (_) {
        throw new Error('RCON adresi çözümlenemedi: ' + this.host);
      }
    }
    this.sock = dgram.createSocket(family === 6 ? 'udp6' : 'udp4');
    this.sock.on('message', (m) => this._onPacket(m));
    this.sock.on('error', (e) => this._shutdown(humanize(e)));
    await new Promise((resolve, reject) => {
      this.sock.connect(this.port, address, (err) => (err ? reject(err) : resolve()));
    });

    await new Promise((resolve, reject) => {
      this._login = { resolve, reject };
      const t = setTimeout(() => {
        this._login = null;
        reject(new Error('RCON cevap vermiyor — IP/port yanlış, sunucu kapalı ya da BattlEye RCON açık değil (beserver.cfg: RConPort / RConPassword).'));
      }, this.timeout);
      this._loginTimer = t;
      this._send(Buffer.concat([Buffer.from([0x00]), Buffer.from(this.password, 'utf8')]));
    }).catch((e) => {
      this._shutdown(null, true);
      throw e;
    });

    this.connected = true;
    this.lastRecv = Date.now();
    // 45 sn komut gönderilmezse BE bağlantıyı düşürür → boş komutla canlı tut.
    this.timers.push(setInterval(() => {
      if (!this.connected) return;
      if (Date.now() - this.lastSent > 25000) this.command('').catch(() => {});
      if (Date.now() - this.lastRecv > 70000) this._shutdown(new Error('RCON sunucusu cevap vermeyi bıraktı.'));
    }, 5000));
    return true;
  }

  _send(payload) {
    if (!this.sock) return;
    this.lastSent = Date.now();
    this.sock.send(buildPacket(payload), (err) => { if (err) this._shutdown(humanize(err)); });
  }

  _onPacket(msg) {
    if (msg.length < 8 || msg[0] !== 0x42 || msg[1] !== 0x45 || msg[6] !== 0xff) return;
    if (crc32(msg.subarray(6)) !== msg.readUInt32LE(2)) return;
    this.lastRecv = Date.now();
    const type = msg[7];

    if (type === 0x00) {
      if (!this._login) return;
      clearTimeout(this._loginTimer);
      const ok = msg[8] === 0x01;
      const l = this._login;
      this._login = null;
      if (ok) l.resolve();
      else l.reject(new Error('RCON şifresi yanlış.'));
      return;
    }

    if (type === 0x01) {
      const seq = msg[8];
      const data = msg.subarray(9);
      const p = this.pending.get(seq);
      if (!p) return;
      if (data.length >= 3 && data[0] === 0x00) {
        const total = data[1];
        const idx = data[2];
        if (!p.parts) p.parts = new Array(total).fill(null);
        if (idx < p.parts.length && p.parts[idx] === null) p.parts[idx] = data.subarray(3);
        if (p.parts.every((x) => x !== null)) this._resolve(seq, Buffer.concat(p.parts).toString('utf8'));
        else this._arm(seq);
        return;
      }
      this._resolve(seq, data.toString('utf8'));
      return;
    }

    if (type === 0x02) {
      const seq = msg[8];
      this._send(Buffer.from([0x02, seq])); // onay
      const now = Date.now();
      const seen = this.recentMsgs.get(seq);
      this.recentMsgs.set(seq, now);
      if (this.recentMsgs.size > 300) {
        for (const [k, t] of this.recentMsgs) if (now - t > 30000) this.recentMsgs.delete(k);
      }
      if (seen && now - seen < 10000) return; // tekrar gönderilmiş aynı mesaj
      this.emit('message', msg.subarray(9).toString('utf8'));
    }
  }

  _arm(seq) {
    const p = this.pending.get(seq);
    if (!p) return;
    clearTimeout(p.timer);
    p.timer = setTimeout(() => {
      if (p.tries < 1 && !p.parts) {
        p.tries++;
        this._send(p.payload);
        this._arm(seq);
      } else {
        this.pending.delete(seq);
        p.reject(new Error('RCON komutu zaman aşımına uğradı.'));
      }
    }, this.timeout);
  }

  _resolve(seq, text) {
    const p = this.pending.get(seq);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(seq);
    p.resolve(text);
  }

  command(cmd, timeout) {
    return new Promise((resolve, reject) => {
      if (!this.connected || !this.sock) return reject(new Error('RCON bağlı değil.'));
      const seq = this.seq;
      this.seq = (this.seq + 1) & 0xff;
      const old = this.pending.get(seq);
      if (old) { clearTimeout(old.timer); old.reject(new Error('RCON sıra numarası yenilendi.')); }
      const payload = Buffer.concat([Buffer.from([0x01, seq]), Buffer.from(String(cmd), 'utf8')]);
      this.pending.set(seq, { resolve, reject, payload, tries: 0, parts: null, timer: null });
      if (timeout) this.timeout = Math.max(this.timeout, timeout);
      this._send(payload);
      this._arm(seq);
    });
  }

  _shutdown(err, silent = false) {
    if (this.closed) return;
    this.closed = true;
    const wasConnected = this.connected;
    this.connected = false;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    clearTimeout(this._loginTimer);
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('RCON bağlantısı kapandı.')); }
    this.pending.clear();
    try { this.sock && this.sock.close(); } catch (_) { /* yok say */ }
    this.sock = null;
    if (this._login) { const l = this._login; this._login = null; l.reject(err || new Error('RCON bağlantısı kapandı.')); }
    if (!silent) this.emit('close', err || null, wasConnected);
  }

  close() { this._shutdown(null); }
}

module.exports = { BattlEyeClient, crc32, buildPacket };
