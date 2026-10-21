'use strict';
const crypto = require('crypto');
const db = require('./db');
const settings = require('./settings');
const permissions = require('./permissions');

// Kullanıcıya gösterilecek, beklenen hata (sunucu loguna yazılmaz)
function userError(message, status = 400) {
  return Object.assign(new Error(message), { expose: true, status });
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function wantsJson(req) {
  const url = req.originalUrl || req.url || '';
  return req.xhr || (req.get('accept') || '').includes('application/json') || url.startsWith('/live/') || url.startsWith('/api/');
}

// Steam girişinin döneceği panel adresi. GÜVENLİK: asla isteğin Host başlığından türetilmez
// (aksi halde başka bir sitenin Steam cevabı sahte Host ile bu panele taşınabilir).
// Kurulumda bir kez kaydedilir, sonra sadece süper admin değiştirebilir.
function baseUrl() {
  return String(settings.get('base_url') || '').trim().replace(/\/+$/, '') || null;
}

// Sadece kurulum sırasında (kurulum anahtarı doğrulanmış oturumda) kullanılır.
function requestBaseUrl(req) {
  return `${req.protocol}://${req.get('host')}`;
}

function flash(req, type, text) {
  if (!req.session) return;
  req.session.flash = req.session.flash || [];
  req.session.flash.push({ type, text });
}

// Oturumdaki personeli her istekte veritabanından okur: yetki değişiklikleri anında geçerli olur.
const loadStaff = wrap(async (req, res, next) => {
  req.staff = null;
  if (req.session && req.session.staffId && db.isReady()) {
    const row = await db.one('SELECT * FROM panel_staff WHERE id = ?', [req.session.staffId]);
    if (row && row.active && (!req.session.staffSteam || req.session.staffSteam === row.steamid)) {
      row.is_super = !!row.is_super;
      row._perms = new Set(permissions.parse(row.perms));
      req.staff = row;
    } else {
      delete req.session.staffId;
    }
  }
  next();
});

function can(staff, perm) {
  if (!permissions.staffCan(staff, perm)) return false;
  const p = permissions.ALL.get(perm);
  if (p && p.module && !settings.moduleOn(p.module)) return false;
  return true;
}

function requireLogin(req, res, next) {
  if (req.staff) return next();
  if (wantsJson(req)) return res.status(401).json({ ok: false, error: 'Oturum süresi doldu, tekrar giriş yapın.' });
  return res.redirect('/login');
}

function requirePerm(...perms) {
  return (req, res, next) => {
    if (!req.staff) return requireLogin(req, res, next);
    if (perms.some((p) => can(req.staff, p))) return next();
    const moduleOff = perms.some((p) => {
      const def = permissions.ALL.get(p);
      return def && def.module && permissions.staffCan(req.staff, p) && !settings.moduleOn(def.module);
    });
    if (moduleOff) {
      if (wantsJson(req)) return res.status(404).json({ ok: false, error: 'Bu modül kapalı.' });
      return res.status(404).render('pages/error', { title: 'Kapalı', code: 404, message: 'Bu modül kapalı ya da veritabanında gerekli tablo yok (Ayarlar > Modüller).' });
    }
    if (wantsJson(req)) return res.status(403).json({ ok: false, error: 'Bu işlem için yetkiniz yok.' });
    return res.status(403).render('pages/error', { title: 'Yetkisiz', code: 403, message: 'Bu sayfaya erişim yetkiniz bulunmuyor.' });
  };
}

function requireSuper(req, res, next) {
  if (req.staff && req.staff.is_super) return next();
  if (wantsJson(req)) return res.status(403).json({ ok: false, error: 'Sadece süper admin.' });
  return res.status(403).render('pages/error', { title: 'Yetkisiz', code: 403, message: 'Bu işlem sadece süper admine açık.' });
}

// CSRF: her oturuma bir anahtar; bütün POST istekleri bu anahtarı taşımak zorunda.
function csrf(req, res, next) {
  if (!req.session) return next();
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  res.locals.csrf = req.session.csrf;
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const sent = String(req.get('x-csrf-token') || (req.body && req.body._csrf) || '');
  const a = Buffer.from(sent);
  const b = Buffer.from(req.session.csrf);
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  if (wantsJson(req)) return res.status(403).json({ ok: false, error: 'Güvenlik anahtarı geçersiz — sayfayı yenileyin.' });
  return res.status(403).render('pages/error', { title: 'Hata', code: 403, message: 'Güvenlik anahtarı geçersiz. Sayfayı yenileyip tekrar deneyin.' });
}

// Basit IP tabanlı hız sınırı
function rateLimit({ windowMs, max, message }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, windowMs).unref();
  return (req, res, next) => {
    const key = req.ip;
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset < now) { h = { n: 0, reset: now + windowMs }; hits.set(key, h); }
    h.n++;
    if (h.n > max) {
      if (wantsJson(req)) return res.status(429).json({ ok: false, error: message });
      return res.status(429).render('pages/error', { title: 'Çok fazla istek', code: 429, message });
    }
    next();
  };
}

const fmt = {
  money(n) {
    const v = Number(n || 0);
    return v.toLocaleString('tr-TR') + ' ' + settings.get('currency');
  },
  num(n) { return Number(n || 0).toLocaleString('tr-TR'); },
  // Kartlar için kısa gösterim: 6,64 Mr ₺
  compact(n, withCurrency = true) {
    const v = Number(n || 0);
    const a = Math.abs(v);
    let out;
    if (a >= 1e9) out = (v / 1e9).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + ' Mr';
    else if (a >= 1e6) out = (v / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + ' Mn';
    else if (a >= 1e4) out = (v / 1e3).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' B';
    else out = v.toLocaleString('tr-TR');
    return withCurrency ? out + ' ' + settings.get('currency') : out;
  },
  date(s) {
    if (!s || String(s).startsWith('0000')) return '—';
    return String(s).slice(0, 16).replace('T', ' ');
  },
  // Veritabanının kendi saatine göre hesaplanan yaş (saniye) — panel ve MySQL farklı saat dilimindeyse de doğru
  agoSec(sec) {
    const d = Math.max(0, Number(sec) || 0);
    if (d < 60) return d + ' sn önce';
    if (d < 3600) return Math.round(d / 60) + ' dk önce';
    if (d < 86400) return Math.round(d / 3600) + ' saat önce';
    return Math.round(d / 86400) + ' gün önce';
  },
  ago(ts) {
    if (!ts) return '—';
    const t = typeof ts === 'number' ? ts : Date.parse(String(ts).replace(' ', 'T'));
    if (!Number.isFinite(t)) return '—';
    const d = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (d < 60) return d + ' sn önce';
    if (d < 3600) return Math.round(d / 60) + ' dk önce';
    if (d < 86400) return Math.round(d / 3600) + ' saat önce';
    return Math.round(d / 86400) + ' gün önce';
  },
};

function locals(req, res, next) {
  res.locals.me = req.staff || null;
  res.locals.can = (p) => can(req.staff, p);
  res.locals.mod = (m) => settings.moduleOn(m);
  res.locals.S = (k) => settings.get(k);
  res.locals.fmt = fmt;
  res.locals.path = req.path;
  res.locals.query = req.query;
  res.locals.flash = (req.session && req.session.flash) || [];
  if (req.session) req.session.flash = [];
  res.locals.title = '';
  next();
}

function pageParams(req, perPage = 50) {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  return { page, perPage, offset: (page - 1) * perPage };
}

module.exports = { userError, wrap, wantsJson, baseUrl, requestBaseUrl, flash, loadStaff, can, requireLogin, requirePerm, requireSuper, csrf, rateLimit, fmt, locals, pageParams };
