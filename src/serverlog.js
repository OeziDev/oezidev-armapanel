'use strict';
// Arma sunucusunun kendi log satırlarını (A3Log kategorileri: ParaLog, IsLog, OlumLog…) oyun logu olayına çevirir.
// Satırlar sunucudaki DB_fnc_panelLog ile panel_serverlog tablosuna düşer.

const CAT_MAP = {
  ParaLog: 'para', AdminParaLog: 'para',
  IsLog: 'ticaret', vItemBuyLog: 'ticaret', SilahLog: 'ticaret',
  AracLog: 'arac', HurdaLog: 'arac',
  EvLog: 'ev',
  EsyaLog: 'esya', ItemLog: 'esya', vItemGiveLog: 'esya',
  OlumLog: 'olum',
  DigerLog: 'suc', RedZoneLog: 'suc',
  BugLog: 'hile', HileLog: 'hile',
  AdminLog: 'admin',
  ChatLog: 'chat', MessageLog: 'chat',
  ServerInfoLog: 'oturum',
};
const AMOUNT_KEYS = ['kazanç', 'fiyat', 'alınan ödül', 'miktar'];

// Para akışı: satırın sahibine (pid) para girdi mi (+1), çıktı mı (-1)?
// mirror: karşı taraf (tpid) aynı parayı ters yönde yaşar (veren ↔ alan). msrc: karşı tarafın kaynak adı.
// cat: satırın oyun logu kategorisini etiket üzerinden düzeltir.
const FLOW = [
  [/^atm para/i, 0, 'ATM'],
  [/^çete para yatırma/i, -1, 'Çete kasasına yatırdı'],
  [/^çete para çekme/i, 1, 'Çete kasasından çekti'],
  [/^elden para verme/i, -1, 'Elden para verdi', { mirror: 'Elden para aldı' }],
  [/^para transferi\(alıcı\)/i, 0, 'Banka transferi (alıcı kaydı)'],
  [/^para transferi/i, -1, 'Banka transferi gönderdi', { mirror: 'Banka transferi aldı' }],
  [/^oyuncu soygunu/i, 1, 'Oyuncu soydu', { mirror: 'Soyuldu', cat: 'suc' }],
  [/^taksi ücreti/i, 1, 'Taksi ücreti', { mirror: 'Taksi ücreti ödedi', cat: 'ticaret' }],
  [/^emlaktan ev alma/i, -1, 'Emlaktan ev aldı', { mirror: 'Emlakta ev sattı' }],
  [/^2\.el araç satın alma/i, -1, '2. el araç aldı', { mirror: '2. el araç sattı' }],
  [/^eşya satış/i, 1, (kv) => 'Eşya satışı' + (kv['eşya'] ? ': ' + kv['eşya'] : '')],
  [/^eşya işleme/i, -1, (kv) => 'Eşya işleme' + (kv['işlem'] ? ': ' + kv['işlem'] : ''), { cat: 'ticaret' }],
  [/^benzin satış/i, 1, 'Benzin satışı', { cat: 'ticaret' }],
  [/^dp görevi/i, 1, 'DP görevi', { cat: 'ticaret' }],
  [/(araç çekme|el koyma) ödülü/i, 1, (kv, label) => label, { cat: 'polis' }],
  [/^medic canlandırma/i, 1, 'Medic canlandırma', { cat: 'polis' }],
  [/^polis (kanıt|depo araması|araç araması|ev baskını|ceza tahsilatı)/i, 1, (kv, label) => label.replace(/\s*\(.*\)$/, ''), { cat: 'polis' }],
  [/ödülü$/i, 1, (kv, label) => label],
  [/soygunu$/i, 1, (kv, label) => label, { cat: 'suc' }],
  [/^yerden para alma/i, 1, 'Yerden para aldı'],
  [/^(ev satış|garajda araç satışı|hurdacı araç satışı)/i, 1, (kv, label) => label],
  [/iadesi$/i, 1, (kv, label) => label],
  [/^ceza ödeme/i, -1, 'Polis cezası ödedi', { cat: 'polis' }],
  [/^lisans satın alma/i, -1, 'Lisans alımı', { cat: 'lisans' }],
  [/^çete (kurma|kapasite)/i, -1, (kv, label) => label, { cat: 'cete' }],
  [/^(plaka değiştirme|araç modifiye|araç tamiri|helikopter bakımı|araç çıkarma ücreti)/i, -1, (kv, label) => label, { cat: 'arac' }],
  [/^(araç satın alma|araç kiralama)/i, -1, (kv, label) => label],
  [/^(akaryakıt alma|benzin bidonu)/i, -1, 'Yakıt'],
  [/^virtual item satın alma/i, -1, 'Eşya alımı'],
  [/^silah dükkanı/i, -1, 'Silah / ekipman alımı'],
  [/(satın alma|ev alma|tedavisi|ücreti|bedeli|atlayışı)$/i, -1, (kv, label) => label],
];
// Türkçe büyük/küçük harf (İ/ı) farkını yok sayan karşılaştırma için
const norm = (x) => String(x || '').toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').replace(/i̇/g, 'i');
for (const r of FLOW) r[0] = new RegExp(norm(r[0].source));
// Para dışı satırlar için kategori düzeltmesi
const CAT_RULES = [
  [/^polis |^kelepçe |^kelepçeleme|^üst araması/i, 'polis'],
  [/maymuncuk/i, 'suc'],
  [/^anahtar /i, 'arac'],
  [/^(çete |çeteden |çeteye )/i, 'cete'],
];
for (const r of CAT_RULES) r[0] = new RegExp(norm(r[0].source));
const UID_IN = /\((\d{17})\)/;

function cleanVal(v) { return String(v).replace(/\((\d{17})\)/g, '').replace(/\s+/g, ' ').trim(); }
function num(v) { const d = String(v).split(/[^\d]+/).join(''); return d && d.length < 16 ? Number(d) : null; }

// Tek satırı olaya çevirir; dönen nesne gamelog.add biçiminde
function parse(cat, line, sender) {
  const raw = String(line || '').trim();
  const e = { cat: CAT_MAP[cat] || 'oturum', action: String(cat || 'Log').slice(0, 24), pid: '', name: '', text: raw, data: { srv: 1, raw: raw.slice(0, 2000) } };

  if (cat === 'ChatLog') {
    const m = /^(.*?):\s(.*?)\((\d{17})\)\s-\s([\s\S]*)$/.exec(raw);
    if (m) Object.assign(e, { name: m[2].trim(), pid: m[3], text: `[${m[1].trim()}] ${m[4]}` });
    return finish(e, sender);
  }
  if (cat === 'ServerInfoLog') {
    if (/^Player (Connected|Disconnected)/i.test(raw)) return null; // RCON giriş/çıkış kaydı zaten var
    const m = UID_IN.exec(raw);
    if (m) e.pid = m[1];
    e.text = raw.replace(/\s*\|\s*/g, ' · ');
    return finish(e, sender);
  }

  let rest = raw;
  const head = /^(.*?)\((\d{17})\)\s*-\s*([\s\S]*)$/.exec(raw);
  if (head && !head[1].includes(' - ')) { e.name = head[1].trim(); e.pid = head[2]; rest = head[3]; }
  else {
    const h2 = /^([^-]+?)\s+-\s+([\s\S]*)$/.exec(raw);
    if (h2) { e.name = h2[1].trim(); rest = h2[2]; }
  }
  const parts = rest.split(/\s+-\s+/).map((s) => s.trim()).filter(Boolean);
  const label = (parts.shift() || '').replace(/^%\d+\s*/, '').trim();
  const kv = [];
  for (const p of parts) {
    const m = /^([^:]+?)\s*:\s*([\s\S]*)$/.exec(p);
    if (m) kv.push([m[1].trim(), m[2].trim()]);
    else kv.push(['', p]);
  }
  for (const [, v] of kv) {
    const t = /^(.*?)\((\d{17})\)/.exec(v);
    if (t && t[2] !== e.pid) { e.tpid = t[2]; e.tname = t[1].trim(); break; }
  }
  // Tutar: para satırlarında "Miktar" paradır; ticaret/eşya satırlarında adettir
  const itemLine = kv.some(([k]) => /^(eşya|item)$/i.test(k.trim()));
  const keys = ['para', 'suc', 'arac', 'ev'].includes(e.cat) || !itemLine ? AMOUNT_KEYS : AMOUNT_KEYS.filter((k) => k !== 'miktar');
  const get = (key) => { const hit = kv.find(([k]) => k.toLowerCase() === key); return hit ? num(hit[1]) : null; };
  for (const k of keys) { const n = get(k); if (n !== null) { e.amount = n; break; } }
  if (cat === 'vItemBuyLog' && get('miktar') !== null && get('birimfiyat') !== null) e.amount = get('miktar') * get('birimfiyat');
  e.text = (label || cat) + (kv.length ? ' — ' + kv.map(([k, v]) => (k ? `${k}: ${cleanVal(v)}` : cleanVal(v))).join(' · ') : '');
  if (cat === 'AdminParaLog') e.data.admin = 1;
  flow(e, label, kv);
  return finish(e, sender);
}

// Yön, kaynak ve kategori. Tutarı olmayan satırın yönü 0'dır.
function flow(e, label, kv) {
  const kvo = {};
  for (const [k, v] of kv) if (k) kvo[norm(k)] = cleanVal(v);
  const low = norm(label);
  for (const [re, cat] of CAT_RULES) if (re.test(low)) { e.cat = cat; break; }
  const rule = FLOW.find(([re]) => re.test(low));
  let dir = 0;
  let src = label;
  if (rule) {
    const [, d, s, opt = {}] = rule;
    dir = d;
    src = typeof s === 'function' ? s(kvo, label) : s;
    if (opt.cat) e.cat = opt.cat;
    if (opt.mirror && e.tpid) { e.mirror = 1; e.msrc = opt.mirror; }
  } else if (kvo['kazanç'] !== undefined || kvo['alinan ödül'] !== undefined) dir = 1;
  else if (kvo.fiyat !== undefined) dir = /satiş/.test(low) && !/satin/.test(low) ? 1 : -1;
  if (/^eşya işleme/.test(low) && kvo.fiyat === undefined) dir = 0; // lisanslı işlemede para yok
  if (e.data.admin && /^elden para verme/.test(low)) { src = 'Admin olarak para verdi'; e.msrc = 'Adminden para aldı'; }
  if (e.amount === undefined || e.amount === null) dir = 0;
  e.dir = dir;
  e.src = String(src || '').slice(0, 64);
}

function finish(e, sender) {
  if (e.cat === 'hile') { e.flag = 1; e.data._r = 'Sunucu hile / bug kaydı'; }
  // Satırı gönderen oyuncu satırda hiç geçmiyorsa başkası adına yazılmış olabilir (sahte log)
  if (sender && /^\d{17}$/.test(sender) && !e.data.raw.includes(sender)) {
    e.flag = 1;
    e.data._r = 'Şüpheli kayıt: satırı başka bir oyuncu gönderdi';
    e.data.sender = sender;
  }
  e.text = e.text.slice(0, 600);
  return e;
}

module.exports = { parse, CAT_MAP };
