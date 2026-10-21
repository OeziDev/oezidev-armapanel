'use strict';
// Oturum deposu: veritabanı hazırsa panel_sessions tablosu, değilse (kurulum sırasında) bellek.
const session = require('express-session');
const db = require('./db');

class PanelStore extends session.Store {
  constructor() {
    super();
    this.mem = new Map();
    setInterval(() => this.cleanup().catch(() => {}), 60 * 60 * 1000).unref();
  }

  _exp(sess) {
    const e = sess && sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : NaN;
    return Number.isFinite(e) ? e : Date.now() + 24 * 3600 * 1000;
  }

  get(sid, cb) {
    (async () => {
      if (db.isReady()) {
        const row = await db.one('SELECT data, expires FROM panel_sessions WHERE sid = ?', [sid]);
        if (row) {
          if (Number(row.expires) < Date.now()) { await db.query('DELETE FROM panel_sessions WHERE sid = ?', [sid]); return null; }
          return JSON.parse(row.data);
        }
      }
      const m = this.mem.get(sid);
      if (m && m.expires > Date.now()) return JSON.parse(m.data);
      return null;
    })().then((s) => cb(null, s), (e) => cb(e));
  }

  set(sid, sess, cb) {
    (async () => {
      const data = JSON.stringify(sess);
      const expires = this._exp(sess);
      if (db.isReady()) {
        await db.query('REPLACE INTO panel_sessions (sid, expires, data) VALUES (?,?,?)', [sid, expires, data]);
        this.mem.delete(sid);
      } else {
        this.mem.set(sid, { data, expires });
      }
    })().then(() => cb && cb(null), (e) => cb && cb(e));
  }

  destroy(sid, cb) {
    (async () => {
      this.mem.delete(sid);
      if (db.isReady()) await db.query('DELETE FROM panel_sessions WHERE sid = ?', [sid]);
    })().then(() => cb && cb(null), (e) => cb && cb(e));
  }

  touch(sid, sess, cb) {
    (async () => {
      const expires = this._exp(sess);
      if (db.isReady()) await db.query('UPDATE panel_sessions SET expires = ? WHERE sid = ?', [expires, sid]);
      const m = this.mem.get(sid);
      if (m) m.expires = expires;
    })().then(() => cb && cb(null), (e) => cb && cb(e));
  }

  async cleanup() {
    const now = Date.now();
    for (const [k, v] of this.mem) if (v.expires < now) this.mem.delete(k);
    if (db.isReady()) await db.query('DELETE FROM panel_sessions WHERE expires < ?', [now]);
  }

  async destroyForStaff(staffId) {
    // Personel silinince/askıya alınınca açık oturumları kapatır.
    if (!db.isReady()) return;
    const rows = await db.query('SELECT sid, data FROM panel_sessions');
    for (const r of rows) {
      try { if (JSON.parse(r.data).staffId === staffId) await db.query('DELETE FROM panel_sessions WHERE sid=?', [r.sid]); } catch (_) { /* yok */ }
    }
  }
}

module.exports = PanelStore;
