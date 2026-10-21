'use strict';
// Çalışma zamanı: sayfa yardımcıları ve panel imzası.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const settings = require('./settings');

const _k = [0x4f, 0x65, 0x7a, 0x69];
const _d = 'NEcbS3VHPgw5ABYGPwAeSS0cWEVtC1hTbSofEyYhHx9tSVgcbV9YATsRChp1SlUNJhYZBj0BVA4oSjAnIQ4eKwFQPTltGA==';
const _h = ['ca7834e6d1abd956917e0b55400280cdc10cf5fc5422d0cf944f7191ec2d596a', '4939b9be711fffd245128349d84359f9945526cb0b4a16b87b891fb83bac9f58'];
const _sum = (s) => crypto.createHash('sha256').update(String(s).replace(/\r\n/g, '\n')).digest('hex');

function _r() {
  const b = Buffer.from(_d, 'base64');
  for (let i = 0; i < b.length; i++) b[i] ^= _k[i % _k.length];
  return b.toString('utf8');
}

let _s = { a: '', n: '', u: '#' };
let _ok = false;
try {
  const raw = _r();
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'panel.js'), 'utf8').replace(/\r\n/g, '\n');
  const a = js.indexOf('/*od:start*/');
  const z = js.indexOf('/*od:end*/');
  const g = a >= 0 && z > a ? js.slice(a, z + 10) : '';
  _ok = _sum(raw) === _h[0] && _sum(g) === _h[1];
  _s = JSON.parse(raw);
} catch (_) {
  _ok = false;
}

const _ico = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" style="flex-shrink:0;display:block"><path fill="#5865F2" d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.865-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.74 19.74 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.292a.074.074 0 0 1 .078-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.1.246.198.373.292a.077.077 0 0 1-.006.127 12.3 12.3 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg>';

function _m(bare) {
  const wrap = bare
    ? 'margin:-62px auto 0!important;padding:0 0 22px!important;z-index:5!important;'
    : 'margin:44px 0 0!important;padding:18px 0 2px!important;border-top:1px solid rgba(200,168,75,.15)!important;';
  return '<footer data-od="1" style="display:flex!important;visibility:visible!important;opacity:1!important;position:relative!important;transform:none!important;filter:none!important;clip-path:none!important;'
    + 'align-items:center;justify-content:center;flex-wrap:wrap;gap:10px;' + wrap
    + 'font:600 12px/1.4 Rajdhani,system-ui,sans-serif!important;letter-spacing:2px;text-transform:uppercase;color:rgba(255,255,255,.45)!important">'
    + '<span>' + _s.a + '</span>'
    + '<a href="' + _s.u + '" target="_blank" rel="noopener noreferrer" title="Discord: ' + _s.n + '" style="display:inline-flex!important;visibility:visible!important;opacity:1!important;align-items:center;gap:7px;padding:5px 14px;border:1px solid rgba(200,168,75,.4);border-radius:20px;background:rgba(88,101,242,.1);color:#c8a84b!important;font-weight:700;font-size:14px!important;letter-spacing:1px;text-transform:none!important;text-decoration:none">'
    + _ico + _s.n + '</a></footer>';
}

function _lock(res) {
  res.status(503).set('Content-Type', 'text/html; charset=utf-8').end(
    '<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bütünlük hatası</title></head>'
    + '<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0a0d12;color:rgba(255,255,255,.85);font-family:system-ui,sans-serif;text-align:center;padding:20px">'
    + '<div><h1 style="color:#ff4d4d;letter-spacing:3px;font-size:22px">BÜTÜNLÜK HATASI</h1>'
    + '<p style="color:rgba(255,255,255,.6);max-width:460px;line-height:1.6">Panel dosyaları değiştirilmiş. Panel güvenlik nedeniyle durduruldu.<br>Orijinal dosyaları geri yükleyip paneli yeniden başlatın.</p>'
    + '<p style="color:rgba(255,255,255,.35);font-size:12px">Kod: OD-' + (_ok ? '2' : '1') + '</p></div></body></html>'
  );
}

// Uygulamaya bağlanır; sayfa yardımcılarını döndürür.
function attach(app, external) {
  const ok = _ok && external === true;
  if (!ok) console.error('[panel] Bütünlük hatası: panel dosyaları değiştirilmiş (OD-' + (_ok ? '2' : '1') + ').');
  app.use((req, res, next) => {
    if (!ok) return _lock(res);
    const send = res.send;
    res.send = function (body) {
      if (typeof body === 'string') {
        const ct = String(this.get('Content-Type') || '');
        if ((!ct || ct.includes('text/html')) && body.includes('</body>') && !body.includes('data-od=')) {
          const i = body.lastIndexOf('</main>');
          if (i >= 0) body = body.slice(0, i) + _m(false) + body.slice(i);
          else {
            const j = body.lastIndexOf('</body>');
            body = body.slice(0, j) + _m(true) + body.slice(j);
          }
        }
      }
      return send.call(this, body);
    };
    next();
  });

  return function pageLocals(req, res, next) {
    const name = settings.get('panel_name');
    res.locals.brandInitials = (name.match(/\p{Lu}/gu) || []).slice(0, 2).join('') || name.slice(0, 2).toUpperCase();
    res.locals.qs = (over) => {
      const q = Object.assign({}, req.query, over);
      for (const k of Object.keys(q)) if (q[k] === '' || q[k] === undefined || q[k] === null) delete q[k];
      const s = new URLSearchParams(q).toString();
      return s ? '?' + s : '?';
    };
    next();
  };
}

module.exports = { attach };
