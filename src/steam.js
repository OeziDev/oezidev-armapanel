'use strict';
// Steam OpenID girişi + Steam64 → BattlEye GUID dönüşümü + profil bilgisi.
const crypto = require('crypto');

const STEAM_OPENID = 'https://steamcommunity.com/openid/login';
const usedNonces = new Map(); // tekrar oynatma (replay) koruması

function authUrl(baseUrl) {
  const params = new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'checkid_setup',
    'openid.return_to': baseUrl + '/auth/steam/return',
    'openid.realm': baseUrl,
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
    'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
  });
  return STEAM_OPENID + '?' + params.toString();
}

function cleanupNonces() {
  const cutoff = Date.now() - 15 * 60 * 1000;
  for (const [n, t] of usedNonces) if (t < cutoff) usedNonces.delete(n);
}

// Steam'den gelen cevabı doğrular. Başarılıysa Steam64 ID döner, değilse hata fırlatır.
async function verify(query, baseUrl) {
  const q = query || {};
  if (q['openid.mode'] !== 'id_res') throw new Error('Steam girişi iptal edildi.');
  if (q['openid.op_endpoint'] !== STEAM_OPENID) throw new Error('Geçersiz Steam cevabı (endpoint).');

  // Cevap BU panel için mi üretilmiş? (başka siteden alınan cevabın taşınmasını engeller)
  const expectedReturn = baseUrl + '/auth/steam/return';
  const returnTo = String(q['openid.return_to'] || '');
  if (returnTo.split('?')[0] !== expectedReturn) throw new Error('Steam cevabı bu panele ait değil (return_to uyuşmuyor).');

  const m = /^https?:\/\/steamcommunity\.com\/openid\/id\/(7656119\d{10})$/.exec(String(q['openid.claimed_id'] || ''));
  if (!m) throw new Error('Geçersiz Steam kimliği.');
  if (q['openid.identity'] !== q['openid.claimed_id']) throw new Error('Steam kimlikleri uyuşmuyor.');

  const nonce = String(q['openid.response_nonce'] || '');
  const nonceTime = Date.parse(nonce.slice(0, 20));
  if (!nonce || !Number.isFinite(nonceTime) || Math.abs(Date.now() - nonceTime) > 5 * 60 * 1000) {
    throw new Error('Steam cevabının süresi dolmuş, tekrar deneyin.');
  }
  cleanupNonces();
  if (usedNonces.has(nonce)) throw new Error('Bu Steam cevabı daha önce kullanılmış.');
  usedNonces.set(nonce, Date.now()); // aynı anda gelen iki kopyadan sadece biri geçebilsin

  const signed = String(q['openid.signed'] || '').split(',');
  for (const f of ['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce', 'assoc_handle']) {
    if (!signed.includes(f)) throw new Error('Steam cevabında imzasız alan var: ' + f);
  }

  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (k.startsWith('openid.')) body.set(k, String(v));
  body.set('openid.mode', 'check_authentication');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  let text;
  try {
    const res = await fetch(STEAM_OPENID, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: ctrl.signal,
    });
    text = await res.text();
  } catch (e) {
    throw new Error('Steam sunucusuna ulaşılamadı: ' + (e.name === 'AbortError' ? 'zaman aşımı' : e.message));
  } finally {
    clearTimeout(timer);
  }
  if (!/is_valid\s*:\s*true/i.test(text)) throw new Error('Steam doğrulaması başarısız.');
  return m[1];
}

// BattlEye GUID = md5("BE" + Steam64 ID'nin 8 baytı, little-endian)
function guid(steamid) {
  const s = String(steamid || '');
  if (!/^\d{17}$/.test(s)) return '';
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(BigInt(s));
  return crypto.createHash('md5').update(Buffer.concat([Buffer.from('BE'), buf])).digest('hex');
}

function isSteamId(s) {
  return /^7656119\d{10}$/.test(String(s || ''));
}

async function profile(steamid, apiKey) {
  if (!apiKey || !isSteamId(steamid)) return null;
  const url = 'https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=' + encodeURIComponent(apiKey) + '&steamids=' + steamid;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const j = await res.json();
    const p = j && j.response && j.response.players && j.response.players[0];
    if (!p) return null;
    return { name: String(p.personaname || '').slice(0, 64), avatar: String(p.avatarmedium || p.avatar || '') };
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { authUrl, verify, guid, isSteamId, profile };
