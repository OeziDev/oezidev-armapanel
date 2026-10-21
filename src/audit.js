'use strict';
// Panel logları: her yetkili işlemi kim, ne zaman, kime, ne yaptı.
const db = require('./db');
const touch = require('./touch');

const ACTIONS = {
  login: 'Panele giriş',
  logout: 'Çıkış',
  'player.update': 'Oyuncu düzenleme',
  'player.license': 'Lisans değişikliği',
  'player.gear': 'Envanter düzenleme',
  'player.rollback': 'Oyuncu geri alma',
  'vehicle.give': 'Araç verme',
  'ban.add': 'Ban atma',
  'announce.update': 'Duyuru düzenleme',
  'backup.create': 'Veritabanı yedeği',
  'backup.download': 'Yedek indirme',
  'player.queue': 'Sıraya alınan işlem',
  'pending.apply': 'Bekleyen işlem uygulandı',
  'pending.cancel': 'Bekleyen işlem iptal',
  'rcon.say': 'RCON mesaj',
  'rcon.kick': 'Kick',
  'rcon.ban': 'BattlEye ban',
  'rcon.unban': 'BattlEye unban',
  'rcon.command': 'RCON komutu',
  'rcon.server': 'Sunucu kontrolü',
  'vehicle.update': 'Araç düzenleme',
  'vehicle.delete': 'Araç silme',
  'gang.update': 'Çete düzenleme',
  'house.update': 'Ev düzenleme',
  'wanted.clear': 'Aranma temizleme',
  'borsa.update': 'Borsa fiyatı',
  'ban.delete': 'Oyun içi ban kaldırma',
  'note.add': 'Not ekleme',
  'note.delete': 'Not silme',
  'reimburse.add': 'Tazminat',
  'protected.add': 'Koruma listesine ekleme',
  'protected.delete': 'Koruma listesinden çıkarma',
  'staff.add': 'Personel ekleme',
  'staff.update': 'Personel yetki düzenleme',
  'staff.delete': 'Personel silme',
  'settings.update': 'Ayar değişikliği',
  'gamelog.export': 'Oyun logu dışa aktarma',
  'setup.complete': 'Kurulum',
  'legacy.import': 'Eski panel verisi aktarımı',
  legacy: 'Eski panel kaydı',
};

async function log(req, action, { target = '', targetName = '', details = '' } = {}) {
  try {
    const me = req && req.staff;
    touch.mark(action, target, me ? me.name : 'Panel (otomatik)');
    await db.query(
      'INSERT INTO panel_logs (staff_steamid, staff_name, action, target, target_name, details, ip) VALUES (?,?,?,?,?,?,?)',
      [
        me ? me.steamid : '',
        me ? me.name : 'Sistem',
        String(action).slice(0, 48),
        String(target || '').slice(0, 64),
        String(targetName || '').slice(0, 64),
        details ? String(details).slice(0, 4000) : null,
        req ? String(req.ip || '').slice(0, 64) : '',
      ]
    );
  } catch (e) {
    console.error('[log] yazılamadı:', e.message);
  }
}

module.exports = { log, ACTIONS };
