<p align="center"><img src="docs/images/banner.png" alt="ArmaPanel — Altis Life yönetim paneli" width="100%"></p>

<p align="center">
  <a href="README.md">🇬🇧 English</a> · 🇹🇷 <b>Türkçe</b> · <a href="README.de.md">🇩🇪 Deutsch</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/lisans-AGPL--3.0-c8a84b?style=flat-square" alt="Lisans: AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A518.17-3c873a?style=flat-square" alt="Node 18.17+">
  <img src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20(geli%C5%9Ftirme)-555?style=flat-square" alt="Platform">
  <img src="https://img.shields.io/badge/Arma%203-Altis%20Life-8a6d2b?style=flat-square" alt="Arma 3 Altis Life">
  <a href="https://discord.gg/JNnkdBN5GP"><img src="https://img.shields.io/badge/Discord-OeziDev-5865F2?style=flat-square&logo=discord&logoColor=white" alt="Discord"></a>
</p>

# ArmaPanel — Altis Life Yönetim Paneli

**Arma 3 Altis Life** sunucuları için Node.js ile sıfırdan yazılmış web yönetim paneli. Yetkililer Steam ile giriş yapar, her ayar tarayıcıdan yapılır ve panel oyuncuların sunucuda yaptığı her şeyi loglar: kim kime para verdi, hangi iş ne kadar kazandırdı, kim kimin aracını çaldı.

## Özellikler

**Sunucu ve oyuncular**
- **Steam ile giriş**: şifre yok. Yetkililer Steam64 ID ile eklenir, her yetki ayrı bir anahtar.
- **Canlı BattlEye RCON**: online oyuncular, mesaj, kick, ban/unban, kilitle, restart, kapat; chat ve giriş/çıkışların aktığı canlı konsol.
- **Oyuncular**: arama ve sıralama; para, polis/medic/admin/donator seviyesi, lisans ve kara listeyi satırda düzenleme; envantere eşya verme ve silme; araç verme, devretme ve geri getirme; ev depolarını yönetme.
- **Online oyuncu koruması**: Altis Life, oyundaki oyuncunun parasını ve lisanslarını veritabanına geri yazar. Bu yüzden online oyuncuya yapılan değişiklikler sıraya alınır, oyuncu çıkınca otomatik uygulanır.
- **Geri alma (rollback)**: her gün her oyuncunun parası, envanteri, lisansları, seviyeleri ve araçları saklanır. Ne değişeceğini önce görürsün, sadece istediğin bölümü geri alırsın.

**Tam oyun logu**
- Veritabanındaki her değişiklik otomatik loglanır (para, araç, ev, depo, lisans, çete, aranma, envanter). Arma sunucusunda hiçbir dosyaya dokunmak gerekmez.
- İsteğe bağlı [sunucu log modülü](arma-module/README.md) ile sunucunun zaten yazdığı her log satırı da panele düşer: satışlar, verilen para, havaleler, soygunlar, polis işlemleri, eşya işleme, alımlar, ölümler, chat.
- **Oyuncu başına para akışı**: nereden kazandı (ürün ürün eşya satışı, iş ödülleri, soygun…), nereye harcadı, **kimden para geldi**, kime para gitti.
- **Ekonomi sayfası**: zamana göre toplam para, ekonomiye hangi işlerden para girdiği, oyuncular arası en büyük para akışları, adminlerin oyun içinde ve panelden kime ne kadar dağıttığı.
- **Alarmlar** (menüde ve isteğe bağlı Discord'da): kaynağı loglarda olmayan büyük para artışı, dupe/hile kayıtları, panel dışından yapılan seviye değişikliği, çoklu hesap.

**Moderasyon**
- **Banlar**: süreli ya da kalıcı oyun banı ve chat banı; kanıt bağlantısı, isteğe bağlı BattlEye banı, süre dolunca otomatik kaldırma ve geçmiş.
- **Çoklu hesap tespiti**: aynı IP'den *farklı bir Steam hesabı* girince uyarı. Aynı oyuncu tekrar girince yanlış alarm yok; aile ve internet kafe için IP beyaz listesi var.
- **Cihaz kimliği** (Arma'nın izin verdiği en HWID'ye yakın şey, log modülünün parçası): aynı bilgisayarda kullanılan Steam hesaplarını birbirine bağlar. Banlı bir oyuncunun bilgisayarından yeni hesapla girilirse panel alarm verebilir, atabilir ya da aynı süreyle banlayabilir.
- Her oyuncuda **risk kartı**: alarmlar, hile kayıtları, kick'ler, banlar, uyarılar, aynı IP ve aynı cihazdaki hesaplar.
- Notlar, tazminat (para gerçekten hesaba yatar), koruma listesi, Steam ↔ BattlEye GUID dönüştürücü, zamanlanmış oyun içi duyurular, veritabanı yedeği.

**Kurulum ve işletme**
- Tek komutla Linux kurulumu (Ubuntu/Debian): Node.js, PM2, güvenlik duvarı, isteğe bağlı nginx + ücretsiz SSL.
- Tarayıcıda 4 adımlı kurulum sihirbazı: veritabanı, RCON, sunucu adı, ilk süper admin.
- Discord botları ve web siteleri için salt okunur JSON API.
- Eski PHP AdminPanel'den yetkilileri, logları, notları ve tazminatları içeri aktarır.

## Ekran görüntüleri

| | |
|---|---|
| ![Dashboard](docs/images/dashboard.png) | ![Oyuncu — para akışı](docs/images/player.png) |
| **Dashboard** — online oyuncular, alarmlar, son hareketler | **Oyuncu** — risk kartı ve para akışı |
| ![Oyun logu](docs/images/gamelog.png) | ![Ekonomi](docs/images/economy.png) |
| **Oyun logu** — her oyuncu hareketi, filtrelenebilir | **Ekonomi** — para nereden geliyor |
| ![Aynı cihaz](docs/images/player-risk-device.png) | ![Canlı konsol](docs/images/console.png) |
| **Risk kartı** — aynı bilgisayardaki (banlı) hesap | **Canlı RCON konsolu** |
| ![Yetkiler](docs/images/staff-permissions.png) | ![Banlar](docs/images/bans.png) |
| **Yetkili yetkileri** — her işlem için bir anahtar | **Banlar** — süreli, kanıtlı, geçmişiyle |

<p align="center"><img src="docs/images/mobile-dashboard.png" width="260" alt="Mobil dashboard"> &nbsp; <img src="docs/images/mobile-player.png" width="260" alt="Mobil oyuncu sayfası"> &nbsp; <img src="docs/images/login.png" width="420" alt="Steam ile giriş"></p>

*Ekran görüntüleri uydurma oyunculardan oluşan bir demo veritabanıyla alındı.*

## Gereksinimler

- Linux sunucu (kurulum script'i için Ubuntu 20.04+ / Debian 11+). Panelin kendisi Node.js 18.17+ çalışan her yerde çalışır.
- Altis Life MySQL/MariaDB veritabanı (extDB3'ün kullandığı).
- Arma sunucusunda BattlEye RCON açık olmalı (`beserver_x64.cfg` içinde `RConPort` ve `RConPassword`). Zorunlu değil ama canlı özellikler için gerekli.

## Kurulum (Ubuntu / Debian)

```bash
git clone https://github.com/OeziDev/oezidev-armapanel /opt/armapanel
cd /opt/armapanel
sudo bash install.sh
```

git yoksa: **Code › Download ZIP** ile indir, `/opt/armapanel` klasörüne açıp `sudo bash install.sh` çalıştır.

Script iki şey sorar, ikisinde de Enter'a basıp geçebilirsin:

| Soru | Açıklama |
|---|---|
| Panel portu | Varsayılan `8080`. Port doluysa boş bir port bulur. |
| Alan adı | Örnek: `panel.siteadi.com`. Girersen nginx ve ücretsiz SSL (Let's Encrypt) kurulur. Boş bırakırsan panel `http://SUNUCU_IP:8080` adresinde açılır. |

Script Node.js 20'yi (yoksa), bağımlılıkları ve PM2'yi kurar (panel arka planda çalışır, sunucu açılınca kendiliğinden başlar), güvenlik duvarını açar (UFW açıksa), isteğe bağlı nginx + SSL kurar. Sonunda bir **kurulum bağlantısı** yazar:

```
http://SUNUCU_IP:8080/setup?token=4f2a…
```

Bağlantıyı tarayıcıda aç ve **kimseyle paylaşma**: kurulumu bitiren kişi panelin sahibi olur.

Soru sorulmasın istersen: `sudo bash install.sh --port 8080 --domain panel.siteadi.com --email mail@site.com --yes`

### Kurulum sihirbazı

1. **Veritabanı**: Altis Life MySQL bilgileri. Panelin kendi tabloları `panel_` ön ekiyle oluşturulur; oyunun tablolarına dokunulmaz.
2. **Sunucu (RCON)**: Arma sunucusunun IP'si, `RConPort` ve `RConPassword`. Sunucu kapalıysa "Şimdilik atla" diyebilirsin, panel sunucu açılınca bağlanır.
3. **Panel**: sunucu adı ve para birimi. Polis, medic, admin ve donator seviye limitleri veritabanından otomatik algılanır.
4. **Süper admin**: "Steam ile giriş yap" butonuna bas. Giriş yapan Steam hesabı süper admin olur.

Diğer yetkilileri sonra **Personel** sayfasından Steam64 ID ile ekleyip gereken yetkileri açarsın.

> Kurulumu hangi adresten yaptıysan panelin kalıcı adresi o olur ve Steam girişi hep oraya döner. Bu, başka bir sitenin Steam girişinin bu panele taşınmasını engeller. Sonradan alan adı bağlarsan `sudo bash install.sh --domain ...` adresi günceller; elle değiştirmek için **Ayarlar › Genel › Panel adresi** ya da `node src/cli.js set-url https://...`.

### Arma sunucusu ve MySQL başka makinedeyse

Panel Linux VPS'te, Arma sunucusu ve MySQL başka (ör. Windows) bir makinede olabilir.

```sql
CREATE USER 'armapanel'@'PANEL_VPS_IP' IDENTIFIED BY 'guclu-bir-sifre';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX ON arma3database.* TO 'armapanel'@'PANEL_VPS_IP';
FLUSH PRIVILEGES;
```

- `my.ini` / `my.cnf` dosyasında `bind-address = 0.0.0.0` olmalı.
- Güvenlik duvarında 3306 TCP'yi ve RCON portunu (UDP) **sadece panelin IP'sine** aç.
- MySQL'in `root` kullanıcısını kullanma.

## Sunucu log modülü (isteğe bağlı)

Modül olmadan panel veritabanında **neyin** değiştiğini görür. Modül **nedenini** ekler: sunucunun zaten yazdığı log satırlarını (A3Log vb.) panele de gönderir. Para akışı, iş kazançları, polis ve suç logları ve cihaz kimliği bununla çalışır.

Kurulum üç küçük adım (bir sunucu fonksiyonu, log fonksiyonuna bir satır, `CfgRemoteExec.hpp`'ye bir satır): **[arma-module/README.md](arma-module/README.md)**. Log satırı biçimi ve panelin tanıdığı bütün etiketler: [arma-module/LOG-FORMAT.md](arma-module/LOG-FORMAT.md).

## Yetkiler

Her yetkilinin anahtarları ayrıdır, değişiklik hemen geçerli olur:

- **Oyuncular**: görüntüle, nakit/banka, polis, medic, oyun içi admin, donator, lisanslar, kara liste, envanter, geri alma
- **Sunucu (RCON)**: online liste, mesaj, kick, ban/unban, canlı konsol, serbest komut, kilitle, restart, kapat
- **Oyun dünyası**: araçlar, çeteler, evler, arananlar (görüntüle / düzenle ayrı)
- **Moderasyon**: oyun banları, notlar, tazminat, bekleyen işlemler, koruma listesi, Steam/GUID, admin istatistikleri
- **Oyun logu**: genel log, para logları + ekonomi, chat, IP adresleri, CSV indirme
- **Panel**: loglar, personel yönetimi, ayarlar, duyurular, yedekler

**Süper admin** her şeyi yapabilir. Personel yönetebilen biri sadece kendinde olan yetkileri verebilir. Son süper admin silinemez.

## API

Discord botu ya da web sitesi için salt okunur JSON API. **Ayarlar › API**'den açılır.

```
GET /api/v1/status            sunucu durumu + online oyuncular
GET /api/v1/stats             oyuncu, araç, çete, ev, toplam para
GET /api/v1/player/<steam64>  oyuncu bilgisi
GET /api/v1/richlist?limit=10
GET /api/v1/wanted
GET /api/v1/gangs
Başlık: Authorization: Bearer <API_ANAHTARI>
```

## Bakım

```bash
pm2 logs armapanel                              # canlı log
pm2 restart armapanel                           # yeniden başlat
cd /opt/armapanel && git pull && sudo bash update.sh   # son sürüme güncelle
node src/cli.js add-admin 7656119XXXXXXXXXX     # panele giremezsen bir hesabı süper admin yap
node src/cli.js set-url https://panel.siteadi.com
node src/cli.js set-port 8081                   # sonra: pm2 restart armapanel
```

- `config/` klasöründe veritabanı bağlantısı ve gizli anahtarlar durur (`config.json`, sadece root okuyabilir). Silme ve paylaşma. Depoda yer almaz, `git pull` ona dokunmaz.
- Yedek için `config/config.json` ve `panel_*` tabloları yeterli. Panel ayrıca her gün veritabanı yedeği alır (**Ayarlar › Yedekler**).

## Kendi bilgisayarında geliştirme (Windows / VS Code)

1. **Node.js 20 LTS** ve yerel bir MySQL kur (XAMPP, WAMP ya da MySQL). Boş bir veritabanına Altis Life dökümünü aktar.
   > Yerel paneli canlı veritabanına bağlama: sihirbaz panel adresini `http://localhost:8080` olarak kaydeder ve canlı paneldeki Steam girişi bozulur.
2. `npm install`, sonra VS Code'da **F5** ("ArmaPanel'i başlat") ya da `npm run dev`.
3. Terminalde çıkan `http://localhost:8080/setup?token=…` bağlantısını aç. Steam girişi localhost'ta da çalışır.

## Lisans

ArmaPanel, **GNU Affero General Public License v3.0** ([LICENSE](LICENSE)) ve madde 7 kapsamındaki ek şartlarla ([NOTICE](NOTICE)) özgür yazılımdır:

- Alt kısımdaki **"Developed by OeziDev"** imzası her sayfada görünür kalmalı. Görünümünü değiştirebilirsin, silemez ve gizleyemezsin. Panel bunu kendisi de kontrol eder.
- Değiştirilmiş sürümler değiştirildiğini belirtmeli ve bu depoya bağlantı vermeli.
- Değiştirilmiş sürümü başkalarına (ör. yetkililerine) kullandırıyorsan değiştirdiğin kaynak kodu onlara da sunmalısın.

Bu şartlar içinde, ticari olsun olmasın her sunucuda kullanabilir ve istediğin gibi değiştirebilirsin.

## Destek

Soru, hata, öneri: bir [issue](https://github.com/OeziDev/oezidev-armapanel/issues) aç ya da **[OeziDev Discord](https://discord.gg/JNnkdBN5GP)** sunucusuna gel.

<p align="center"><sub>Developed by <a href="https://discord.gg/JNnkdBN5GP">OeziDev</a></sub></p>
