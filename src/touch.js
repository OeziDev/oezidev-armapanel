'use strict';
// Panelden yapılan oyun verisi değişikliklerini kısa süre hatırlar.
// İzleyici bir değişiklik bulduğunda "bunu oyuncu mu yaptı, panelden mi yapıldı?" sorusunu buradan cevaplar.
const FAMILY = {
  'player.update': 'player', 'player.license': 'player', 'player.gear': 'player', 'player.rollback': 'player', 'vehicle.give': 'vehicle', 'pending.apply': 'player',
  'vehicle.update': 'vehicle', 'vehicle.delete': 'vehicle',
  'gang.update': 'gang', 'house.update': 'house', 'wanted.clear': 'wanted', 'borsa.update': 'borsa',
};
const KEEP = 15 * 60 * 1000;
let list = [];

function mark(action, target, staffName) {
  const family = FAMILY[action];
  if (!family || !target) return;
  const now = Date.now();
  list.push({ family, target: String(target), by: staffName || 'Panel', at: now });
  if (list.length > 2000) list = list.filter((t) => now - t.at < KEEP);
}

// Son `windowMs` içinde bu hedeflerden birine panelden dokunulduysa yetkilinin adını döndürür.
function find(family, targets, windowMs) {
  const now = Date.now();
  const set = new Set(targets.filter(Boolean).map(String));
  for (let i = list.length - 1; i >= 0; i--) {
    const t = list[i];
    if (now - t.at > windowMs) break;
    if (t.family === family && set.has(t.target)) return t.by;
  }
  return '';
}

module.exports = { mark, find };
