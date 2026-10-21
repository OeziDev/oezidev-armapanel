'use strict';
// TEK yetki listesi. Menü, sayfalar ve işlemler hep buradan kontrol edilir.
// Yeni bir sayfa eklenirse yetkisi buraya yazılır, başka yere değil.

const GROUPS = [
  {
    key: 'players', label: 'Oyuncular', perms: [
      ['players.view', 'Oyuncuları görüntüle'],
      ['players.money', 'Nakit / banka düzenle'],
      ['players.cop', 'Polis seviyesi'],
      ['players.medic', 'Medic seviyesi'],
      ['players.admin', 'Oyun içi admin seviyesi'],
      ['players.donator', 'Donator seviyesi'],
      ['players.licenses', 'Lisansları düzenle'],
      ['players.blacklist', 'Kara liste'],
      ['players.gear', 'Envanter görüntüle'],
      ['players.gear_edit', 'Envantere eşya ver / eşya sil / envanteri temizle'],
      ['players.rollback', 'Oyuncuyu eski haline geri al (rollback)'],
    ],
  },
  {
    key: 'server', label: 'Sunucu (RCON)', perms: [
      ['rcon.view', 'Online oyuncular ve sunucu durumu'],
      ['rcon.message', 'Mesaj gönder'],
      ['rcon.kick', 'Kick'],
      ['rcon.ban', 'BattlEye ban / unban'],
      ['rcon.console', 'Canlı konsolu izle', 'console'],
      ['rcon.command', 'Konsola RCON komutu yaz (yetkisi olduğu komutlar)', 'console'],
      ['rcon.lock', 'Sunucuyu kilitle / aç'],
      ['rcon.restart', 'Restart (görev / sunucu)'],
      ['announce.manage', 'Zamanlanmış duyuruları yönet'],
      ['rcon.shutdown', 'Sunucuyu kapat'],
    ],
  },
  {
    key: 'world', label: 'Oyun Dünyası', perms: [
      ['vehicles.view', 'Araçları görüntüle', 'vehicles'],
      ['vehicles.edit', 'Araç düzenle / sil / ver / devret / geri getir', 'vehicles'],
      ['gangs.view', 'Çeteleri görüntüle', 'gangs'],
      ['gangs.edit', 'Çete düzenle', 'gangs'],
      ['houses.view', 'Evleri görüntüle', 'houses'],
      ['houses.edit', 'Ev düzenle, ev deposundan eşya sil', 'houses'],
      ['wanted.view', 'Arananları görüntüle', 'wanted'],
      ['wanted.edit', 'Aranma kaydını temizle', 'wanted'],
      ['borsa.view', 'Borsayı görüntüle', 'borsa'],
      ['borsa.edit', 'Borsa fiyatı düzenle', 'borsa'],
    ],
  },
  {
    key: 'moderation', label: 'Moderasyon', perms: [
      ['bans.view', 'Oyun içi banları görüntüle', 'bans'],
      ['bans.edit', 'Oyun içi ban at / kaldır (kanıtlı, süreli)', 'bans'],
      ['notes.view', 'Notları görüntüle', 'notes'],
      ['notes.add', 'Not ekle', 'notes'],
      ['notes.delete', 'Not sil', 'notes'],
      ['reimburse.view', 'Tazminatları görüntüle', 'reimburse'],
      ['reimburse.add', 'Tazminat ver', 'reimburse'],
      ['pending.manage', 'Bekleyen işlemleri zorla uygula / iptal et'],
      ['protected.manage', 'Koruma listesini yönet', 'protected'],
      ['steam.view', 'Steam / GUID listesi', 'steam'],
      ['adminstats.view', 'Admin istatistikleri', 'adminstats'],
    ],
  },
  {
    key: 'gamelog', label: 'Oyun Logu', perms: [
      ['gamelog.view', 'Oyun logunu görüntüle (araç, ev, lisans, çete, suç, ekipman, giriş/çıkış, borsa)', 'gamelog'],
      ['gamelog.money', 'Para logları, ekonomi sayfası ve para alarmları', 'gamelog'],
      ['gamelog.chat', 'Chat kayıtları', 'gamelog'],
      ['gamelog.ip', 'Giriş kayıtlarında IP adreslerini gör', 'gamelog'],
      ['gamelog.export', 'Logları CSV olarak indir', 'gamelog'],
    ],
  },
  {
    key: 'panel', label: 'Panel Yönetimi', perms: [
      ['logs.view', 'Panel loglarını görüntüle'],
      ['staff.manage', 'Personel ekle / yetki düzenle'],
      ['settings.manage', 'Ayarları düzenle'],
      ['backup.manage', 'Veritabanı yedeği al / indir'],
    ],
  },
];

const ALL = new Map();
for (const g of GROUPS) for (const [key, label, module] of g.perms) ALL.set(key, { key, label, module: module || null, group: g.key });

function parse(json) {
  if (!json) return [];
  try {
    const arr = JSON.parse(json);
    return Array.isArray(arr) ? arr.filter((k) => ALL.has(k)) : [];
  } catch (_) { return []; }
}

function serialize(list) {
  return JSON.stringify([...new Set(list)].filter((k) => ALL.has(k)));
}

function staffCan(staff, perm) {
  if (!staff || !staff.active) return false;
  if (staff.is_super) return true;
  return staff._perms ? staff._perms.has(perm) : parse(staff.perms).includes(perm);
}

module.exports = { GROUPS, ALL, parse, serialize, staffCan };
