'use strict';
// Altis Life / extDB3 dizi formatı: "[[`license_civ_driver`,1],[`license_civ_boat`,0]]"
// Bu dosya o metinleri güvenle okur ve aynı formatta geri yazar.

function parse(input) {
  if (input === null || input === undefined) return null;
  let s = String(input).trim();
  if (s === '') return null;
  if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"' && s[1] === '[') s = s.slice(1, -1);
  let i = 0;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const val = () => {
    ws();
    const c = s[i];
    if (c === '[') {
      i++;
      const arr = [];
      ws();
      if (s[i] === ']') { i++; return arr; }
      while (i < s.length) {
        arr.push(val());
        ws();
        if (s[i] === ',') { i++; continue; }
        if (s[i] === ']') { i++; return arr; }
        throw new Error('Beklenmeyen karakter: ' + s[i]);
      }
      throw new Error('Kapanmayan dizi');
    }
    if (c === '`' || c === '"' || c === "'") {
      const q = c;
      i++;
      let out = '';
      while (i < s.length) {
        if (s[i] === q) {
          if (s[i + 1] === q) { out += q; i += 2; continue; }
          i++;
          return out;
        }
        out += s[i++];
      }
      throw new Error('Kapanmayan metin');
    }
    const start = i;
    while (i < s.length && !/[,\]\s]/.test(s[i])) i++;
    const tok = s.slice(start, i);
    if (tok === '') throw new Error('Boş değer');
    if (/^(true|false)$/i.test(tok)) return tok.toLowerCase() === 'true';
    if (/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(tok)) return Number(tok);
    return tok;
  };
  const v = val();
  ws();
  if (i !== s.length) throw new Error('Fazla karakter');
  return v;
}

function safeParse(input, fallback = null) {
  try { const v = parse(input); return v === null ? fallback : v; } catch (_) { return fallback; }
}

function toArma(v, q = '`') {
  if (Array.isArray(v)) return '[' + v.map((x) => toArma(x, q)).join(',') + ']';
  if (typeof v === 'string') return q + v.split(q).join(q + q) + q;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return q + q;
}

// Orijinal değer "..." ile sarılıysa yenisini de öyle yazar (extDB3 formatını korur).
function formatLike(original, value) {
  const body = toArma(value);
  const o = original === null || original === undefined ? '"[]"' : String(original).trim();
  return o.startsWith('"') ? '"' + body + '"' : body;
}

// ── Lisanslar ──
function parseLicenses(str) {
  const v = safeParse(str, []);
  if (!Array.isArray(v)) return [];
  return v
    .filter((e) => Array.isArray(e) && typeof e[0] === 'string' && e[0] !== '')
    .map((e) => ({ key: e[0], value: e[1] === true || e[1] === 1 || e[1] === '1' }));
}

function licenseStyle(str) {
  const v = safeParse(str, []);
  if (Array.isArray(v) && v.some((e) => Array.isArray(e) && typeof e[1] === 'boolean')) return 'bool';
  return 'num';
}

function buildLicenses(original, list) {
  const style = licenseStyle(original);
  const arr = list.map((l) => [l.key, style === 'bool' ? !!l.value : (l.value ? 1 : 0)]);
  return formatLike(original && String(original).trim() ? original : '"[]"', arr);
}

const LICENSE_TR = {
  driver: 'Ehliyet', boat: 'Tekne', pilot: 'Pilot', trucking: 'Tır', gun: 'Silah', dive: 'Dalgıç',
  home: 'Ev', rebel: 'Asi', cocaine: 'Kokain', heroin: 'Eroin', marijuana: 'Esrar', medmarijuana: 'Tıbbi Esrar',
  oil: 'Petrol', diamond: 'Elmas', salt: 'Tuz', sand: 'Kum', iron: 'Demir', copper: 'Bakır', cement: 'Çimento',
  admin: 'Admin', taksi: 'Taksi', adac: 'ADAC', bar: 'Bar', cair: 'Polis Pilot', cg: 'Sahil Güvenlik',
  mair: 'Medic Pilot', tutunisleme: 'Tütün İşleme', altinisleme: 'Altın İşleme', meyvesuyu: 'Meyve Suyu',
  alkolticaret: 'Alkol Ticaret', sisesut: 'Şişe Süt', pirinc: 'Pirinç', uzum: 'Üzüm',
  keresteisleme: 'Kereste İşleme', uranyumisleme: 'Uranyum İşleme', glass: 'Cam',
};

function licenseLabel(key) {
  const short = String(key).replace(/^license_(civ|cop|med|east|west|guer|ind)_/i, '');
  return LICENSE_TR[short.toLowerCase()] || short.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

// ── Envanter / diziler ekranda gösterim için ──
function gearItems(str) {
  const v = safeParse(str, null);
  const counts = new Map();
  const add = (name, n = 1) => {
    if (typeof name !== 'string' || !name.trim()) return;
    counts.set(name, (counts.get(name) || 0) + n);
  };
  const walk = (x) => {
    if (Array.isArray(x)) {
      if (x.length === 2 && typeof x[0] === 'string' && typeof x[1] === 'number' && Number.isInteger(x[1]) && x[1] > 0 && x[1] < 100000) {
        add(x[0], x[1]);
        return;
      }
      if (x.length === 3 && typeof x[0] === 'string' && typeof x[1] === 'number' && typeof x[2] === 'number') {
        add(x[0], x[1]);
        return;
      }
      x.forEach(walk);
    } else if (typeof x === 'string') add(x);
  };
  if (v === null) return [];
  walk(v);
  return [...counts.entries()].map(([name, count]) => ({ name, count }));
}

// Envanterden bir eşyayı siler. count = 0 → hepsi. Üst seviyedeki yuvalar (üniforma, yelek, silah…)
// dizinin yerini bozmamak için boş metne çevrilir; iç listelerdeki eşyalar listeden çıkarılır.
function removeGearItem(str, item, count) {
  const v = safeParse(str, null);
  if (!Array.isArray(v)) throw new Error('Envanter verisi okunamadı — veriyi korumak için değişiklik yapılmadı.');
  let left = count > 0 ? count : Infinity;
  let removed = 0;
  const take = (n) => { const d = Math.min(n, left); left -= d; removed += d; return d; };
  const walk = (arr, top) => {
    // Kargo biçimi: [[sınıflar], [adetler]]
    if (arr.length === 2 && Array.isArray(arr[0]) && Array.isArray(arr[1]) && arr[0].length === arr[1].length && arr[0].every((s) => typeof s === 'string') && arr[1].every((n) => typeof n === 'number')) {
      for (let j = arr[0].length - 1; j >= 0 && left > 0; j--) {
        if (arr[0][j] !== item) continue;
        arr[1][j] -= take(arr[1][j]);
        if (arr[1][j] <= 0) { arr[0].splice(j, 1); arr[1].splice(j, 1); }
      }
      return;
    }
    for (let i = arr.length - 1; i >= 0 && left > 0; i--) {
      const x = arr[i];
      if (x === item) {
        take(1);
        if (top) arr[i] = ''; else arr.splice(i, 1);
      } else if (Array.isArray(x) && x[0] === item && typeof x[1] === 'number' && (x.length === 2 || x.length === 3)) {
        if (x.length === 2) {
          x[1] -= take(x[1]);
          if (x[1] <= 0) { if (top) arr[i] = ''; else arr.splice(i, 1); }
        } else {
          take(x[1]);
          if (top) arr[i] = ''; else arr.splice(i, 1);
        }
      } else if (Array.isArray(x)) {
        walk(x, false);
      }
    }
  };
  walk(v, true);
  if (!removed) throw new Error('Bu eşya envanterde bulunamadı (oyuncu bu arada kullanmış ya da atmış olabilir).');
  return { value: formatLike(str, v), removed };
}

// Envantere eşya ekler. Altis Life envanter düzeni (17 öğe):
// 0 üniforma, 1 yelek, 2 çanta, … 8/9 üniforma eşya/şarjör, 10/11 çanta, 12/13 yelek, 16 sanal eşyalar [[ad, adet]]
const GEAR_SLOTS = { uniform: [8, 9], backpack: [10, 11], vest: [12, 13] };
function isMagazine(cls) { return /(^\d+Rnd_|_mag(_|$)|magazine|_Rnd_)/i.test(cls); }
function addGearItem(str, item, count, target) {
  const v = safeParse(str, null);
  if (!Array.isArray(v) || v.length < 17) throw new Error('Bu oyuncunun envanter biçimi tanınmadı (oyuncu en az bir kez oyuna girip çıkmış olmalı).');
  const n = Math.max(1, Math.min(500, parseInt(count, 10) || 1));
  item = String(item || '').trim();
  if (!/^[A-Za-z0-9_\-.]{2,80}$/.test(item)) throw new Error('Geçersiz eşya adı.');
  if (target === 'virtual') {
    if (!Array.isArray(v[16])) v[16] = [];
    const hit = v[16].find((x) => Array.isArray(x) && x[0] === item);
    if (hit) hit[1] = (Number(hit[1]) || 0) + n; else v[16].push([item, n]);
  } else {
    let box = target;
    if (!GEAR_SLOTS[box]) box = v[2] ? 'backpack' : (v[1] ? 'vest' : 'uniform');
    const idx = GEAR_SLOTS[box][isMagazine(item) ? 1 : 0];
    if (!Array.isArray(v[idx])) v[idx] = [];
    for (let i = 0; i < n; i++) v[idx].push(item);
  }
  return { value: formatLike(str, v), count: n };
}

function stringList(str) {
  const v = safeParse(str, []);
  if (!Array.isArray(v)) return [];
  return v.flat(Infinity).filter((x) => typeof x === 'string' && x.trim() !== '');
}

function numberList(str) {
  const v = safeParse(str, []);
  return Array.isArray(v) ? v.flat(Infinity).filter((x) => typeof x === 'number') : [];
}

module.exports = {
  parse, safeParse, toArma, formatLike, parseLicenses, buildLicenses, licenseStyle, licenseLabel, gearItems, removeGearItem, addGearItem, isMagazine, stringList, numberList,
};
