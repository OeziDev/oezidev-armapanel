'use strict';
// Altis Life sanal eşyalarının (Config_vItems) Türkçe adları. Listede olmayan eşya, sınıf adıyla gösterilir.
const TR = {
  oil_unprocessed: 'Ham petrol', oil_processed: 'İşlenmiş petrol',
  apple: 'Elma', peach: 'Şeftali', waterBottle: 'Su şişesi', coffee: 'Kahve', redgull: 'Red Gull', donuts: 'Donut', tbacon: 'Domuz pastırması',
  salema_raw: 'Salema (çiğ)', salema: 'Salema', ornate_raw: 'Ornate (çiğ)', ornate: 'Ornate', mackerel_raw: 'Uskumru (çiğ)', mackerel: 'Uskumru',
  tuna_raw: 'Ton balığı (çiğ)', tuna: 'Ton balığı', mullet_raw: 'Kefal (çiğ)', mullet: 'Kefal', catshark_raw: 'Kedi köpekbalığı (çiğ)', catshark: 'Kedi köpekbalığı',
  turtle_raw: 'Kaplumbağa (çiğ)', turtle_soup: 'Kaplumbağa çorbası',
  hen_raw: 'Tavuk (çiğ)', hen: 'Tavuk', rooster_raw: 'Horoz (çiğ)', rooster: 'Horoz', sheep_raw: 'Koyun (çiğ)', sheep: 'Koyun',
  goat_raw: 'Keçi (çiğ)', goat: 'Keçi', rabbit_raw: 'Tavşan (çiğ)', rabbit: 'Tavşan',
  cannabis: 'Kenevir', marijuana: 'Esrar', heroin_unprocessed: 'İşlenmemiş eroin', heroin_processed: 'Eroin',
  cocaine_unprocessed: 'İşlenmemiş kokain', cocaine_processed: 'Kokain',
  copper_unrefined: 'Bakır cevheri', copper_refined: 'Bakır külçe', iron_unrefined: 'Demir cevheri', iron_refined: 'Demir külçe',
  salt_unrefined: 'Ham tuz', salt_refined: 'Tuz', sand: 'Kum', glass: 'Cam', rock: 'Taş', cement: 'Çimento',
  diamond_uncut: 'Ham elmas', diamond_cut: 'Elmas', goldBar: 'Altın külçe', goldbar: 'Altın külçe',
  blastingcharge: 'Patlayıcı', boltcutter: 'Kilit kesici', defusekit: 'İmha kiti', lockpick: 'Maymuncuk', spikeStrip: 'Çivili şerit',
  storagesmall: 'Küçük depo kutusu', storagebig: 'Büyük depo kutusu', fuelEmpty: 'Boş benzin bidonu', fuelFull: 'Dolu benzin bidonu', pickaxe: 'Kazma',
  tutun: 'Tütün', tutun_islenmis: 'İşlenmiş tütün', uzum: 'Üzüm', pirinc: 'Pirinç', kereste: 'Kereste', uranyum: 'Uranyum',
};

function label(cls) {
  const k = String(cls || '');
  return TR[k] || TR[k.replace(/^life_inv_/, '')] || k;
}

module.exports = { label, TR };
