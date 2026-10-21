#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────
#  ArmaPanel — Linux otomatik kurulum (Ubuntu / Debian)
#
#  Kullanım:
#    sudo bash install.sh
#        → birkaç soru sorar (port, alan adı), gerisini kendisi yapar
#    sudo bash install.sh --port 8080 --domain panel.siteadi.com --email mail@site.com --yes
#        → hiç soru sormadan kurar
#
#  Script'in içinde hiçbir şeyi düzenlemene gerek yok. IP, şifre vb.
#  bilgiler kurulumdan sonra tarayıcıda açılan sihirbazda girilir.
# ─────────────────────────────────────────────────────────────
set -euo pipefail

APP_NAME="armapanel"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_FILE="$APP_DIR/config/config.json"
PORT=""
DOMAIN=""
EMAIL=""
ASSUME_YES=0
NODE_MAJOR=20

c_gold="\e[33m"; c_green="\e[32m"; c_red="\e[31m"; c_dim="\e[2m"; c_off="\e[0m"
info() { echo -e "${c_gold}▶${c_off} $*"; }
ok()   { echo -e "${c_green}✔${c_off} $*"; }
warn() { echo -e "${c_gold}!${c_off} $*"; }
fail() { echo -e "${c_red}✘ $*${c_off}" >&2; exit 1; }

usage() {
  sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --port)   PORT="${2:-}"; shift 2 ;;
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --email)  EMAIL="${2:-}"; shift 2 ;;
    --yes|-y) ASSUME_YES=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) fail "Bilinmeyen seçenek: $1 (yardım: bash install.sh --help)" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || fail "Root olarak çalıştırın:  sudo bash install.sh"
command -v apt-get >/dev/null 2>&1 || fail "Bu script Ubuntu/Debian içindir. Başka bir dağıtımda: Node.js 18+ ve PM2 kurup 'npm ci --omit=dev && pm2 start src/server.js --name armapanel' çalıştırın."
[ -f "$APP_DIR/package.json" ] && [ -f "$APP_DIR/src/server.js" ] || fail "install.sh panel klasörünün içinde olmalı (package.json bulunamadı)."

ask() { # ask "Soru" "varsayılan" DEGISKEN
  local q="$1" def="$2" var="$3" ans=""
  if [ "$ASSUME_YES" -eq 1 ] || [ ! -t 0 ]; then printf -v "$var" '%s' "$def"; return; fi
  read -r -p "$q" ans || true
  printf -v "$var" '%s' "${ans:-$def}"
}

echo
echo -e "${c_gold}  ARMAPANEL — Altis Life Yönetim Paneli kurulumu${c_off}"
echo -e "${c_dim}  Klasör: $APP_DIR${c_off}"
echo

INSTALLED=0
CUR_PORT=8080
if [ -f "$CONFIG_FILE" ]; then
  grep -q '"installed": true' "$CONFIG_FILE" && INSTALLED=1 || true
  CUR_PORT="$(grep -oE '"port": *[0-9]+' "$CONFIG_FILE" | grep -oE '[0-9]+' || echo 8080)"
fi

[ -n "$PORT" ] || ask "Panel portu [$CUR_PORT]: " "$CUR_PORT" PORT
[[ "$PORT" =~ ^[0-9]+$ ]] && [ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || fail "Geçersiz port: $PORT"
if [ -z "$DOMAIN" ]; then
  ask "Alan adı (ör. panel.armaturk.com — yoksa boş bırak, panel IP:$PORT ile açılır): " "" DOMAIN
fi
DOMAIN="$(echo "$DOMAIN" | sed -E 's#^https?://##; s#/.*$##' | tr 'A-Z' 'a-z')"
if [ -n "$DOMAIN" ]; then
  [[ "$DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || fail "Geçersiz alan adı: $DOMAIN"
  [ -n "$EMAIL" ] || ask "SSL sertifikası için e-posta (boş bırakılabilir): " "" EMAIL
fi

# ── 1. Sistem paketleri ──
info "Sistem paketleri kontrol ediliyor…"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq >/dev/null 2>&1 || warn "apt-get update bazı depolarda hata verdi, devam ediliyor."
apt-get install -y -qq curl ca-certificates gnupg >/dev/null
ok "Temel paketler hazır"

# ── 2. Node.js ──
NEED_NODE=1
if command -v node >/dev/null 2>&1; then
  CUR_NODE="$(node -p 'process.versions.node.split(".")[0]')"
  [ "$CUR_NODE" -ge 18 ] && NEED_NODE=0
fi
if [ "$NEED_NODE" -eq 1 ]; then
  info "Node.js $NODE_MAJOR kuruluyor…"
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - >/dev/null 2>&1 || fail "NodeSource deposu eklenemedi."
  apt-get install -y -qq nodejs >/dev/null || fail "Node.js kurulamadı."
fi
ok "Node.js $(node -v)"

# ── 3. Panel bağımlılıkları ──
info "Panel bağımlılıkları kuruluyor…"
cd "$APP_DIR"
if [ -f package-lock.json ]; then
  npm ci --omit=dev --no-audit --no-fund --loglevel=error
else
  npm install --omit=dev --no-audit --no-fund --loglevel=error
fi
ok "Bağımlılıklar kuruldu"

# ── 4. PM2 (paneli arka planda çalıştırır, sunucu açılınca otomatik başlatır) ──
if ! command -v pm2 >/dev/null 2>&1; then
  info "PM2 kuruluyor…"
  npm install -g pm2 --no-audit --no-fund --loglevel=error >/dev/null
fi
ok "PM2 $(pm2 -v 2>/dev/null | tail -1)"

# ── 5. Port kontrolü (sunucuda başka bir uygulama aynı portu kullanıyor olabilir) ──
port_busy() {
  local p="$1"
  if command -v ss >/dev/null 2>&1; then ss -ltnH "( sport = :$p )" 2>/dev/null | grep -q .; else (echo > "/dev/tcp/127.0.0.1/$p") >/dev/null 2>&1; fi
}
OWN_PID="$(pm2 pid "$APP_NAME" 2>/dev/null | head -1 || true)"
if port_busy "$PORT"; then
  OWNER_OK=0
  if [ -n "$OWN_PID" ] && [ "$OWN_PID" != "0" ] && command -v ss >/dev/null 2>&1 && ss -ltnpH "( sport = :$PORT )" 2>/dev/null | grep -q "pid=$OWN_PID,"; then OWNER_OK=1; fi
  if [ "$OWNER_OK" -eq 0 ]; then
    OLD_PORT="$PORT"
    for try in $(seq $((PORT + 1)) $((PORT + 50))); do
      if ! port_busy "$try"; then PORT="$try"; break; fi
    done
    [ "$PORT" != "$OLD_PORT" ] || fail "Port $OLD_PORT dolu ve boş port bulunamadı. --port ile başka bir port verin."
    warn "Port $OLD_PORT başka bir uygulama tarafından kullanılıyor, panel $PORT portunu kullanacak."
  fi
fi

# ── 6. Ayar dosyası ──
mkdir -p "$APP_DIR/config"
chmod 700 "$APP_DIR/config"
set_host() { (cd "$APP_DIR" && node -e "const c=require('./src/config'); c.load(); c.update({ port: $PORT, host: '$1' });"); }
set_host "0.0.0.0"
chmod 600 "$CONFIG_FILE"
ok "Ayar dosyası: config/config.json (port $PORT)"

# ── 7. Paneli başlat ──
info "Panel başlatılıyor…"
if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
  pm2 restart "$APP_NAME" --update-env >/dev/null
else
  pm2 start "$APP_DIR/src/server.js" --name "$APP_NAME" --cwd "$APP_DIR" --time --max-memory-restart 400M >/dev/null
fi
pm2 save >/dev/null
pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || warn "PM2 açılışta başlatma ayarlanamadı (elle: pm2 startup)."

READY=0
for _ in $(seq 1 30); do
  if curl -s -o /dev/null "http://127.0.0.1:$PORT/login"; then READY=1; break; fi
  sleep 1
done
[ "$READY" -eq 1 ] && ok "Panel çalışıyor" || warn "Panel cevap vermedi — loglara bakın: pm2 logs $APP_NAME"

# ── 8. Güvenlik duvarı ──
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow "$PORT/tcp" >/dev/null
  if [ -n "$DOMAIN" ]; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ok "UFW: 80, 443 ve $PORT açıldı"
  else ok "UFW: $PORT açıldı"; fi
elif command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
  firewall-cmd -q --permanent --add-port="$PORT/tcp"
  if [ -n "$DOMAIN" ]; then firewall-cmd -q --permanent --add-service=http --add-service=https; fi
  firewall-cmd -q --reload; ok "firewalld ayarlandı"
fi

# ── 9. Alan adı: nginx + ücretsiz SSL (Let's Encrypt) ──
BASE_URL=""
if [ -n "$DOMAIN" ]; then
  info "nginx kuruluyor ve $DOMAIN ayarlanıyor…"
  apt-get install -y -qq nginx >/dev/null
  NGINX_CONF="/etc/nginx/sites-available/$APP_NAME.conf"
  cat > "$NGINX_CONF" <<'NGINX'
server {
    listen 80;
__IPV6__
    server_name __DOMAIN__;
    client_max_body_size 2m;

    location / {
        proxy_pass http://127.0.0.1:__PORT__;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
    }
}
NGINX
  if [ -f /proc/net/if_inet6 ]; then IPV6_LINE='    listen [::]:80;'; else IPV6_LINE=''; fi
  sed -i "s/__DOMAIN__/$DOMAIN/g; s/__PORT__/$PORT/g" "$NGINX_CONF"
  awk -v l="$IPV6_LINE" '{ if ($0=="__IPV6__") { if (l!="") print l } else print }' "$NGINX_CONF" > "$NGINX_CONF.tmp" && mv "$NGINX_CONF.tmp" "$NGINX_CONF"
  ln -sf "$NGINX_CONF" "/etc/nginx/sites-enabled/$APP_NAME.conf"
  NGINX_OK=1
  if ! nginx -t >/dev/null 2>&1; then
    NGINX_OK=0
    warn "nginx ayarı test edilemedi (nginx -t). Panel şimdilik IP:$PORT ile açık kalıyor."
    nginx -t 2>&1 | tail -2 | sed 's/^/    /'
  fi
fi
if [ -n "$DOMAIN" ] && [ "${NGINX_OK:-0}" -eq 1 ]; then
  systemctl enable nginx >/dev/null 2>&1 || true
  systemctl reload nginx >/dev/null 2>&1 || systemctl restart nginx >/dev/null 2>&1 || service nginx restart >/dev/null 2>&1 || warn "nginx yeniden başlatılamadı: systemctl restart nginx" 
  ok "nginx: $DOMAIN → 127.0.0.1:$PORT"

  SERVER_IP="$(curl -s --max-time 5 https://api.ipify.org || true)"
  DNS_IP="$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR==1{print $1}' || true)"
  if [ -n "$SERVER_IP" ] && [ "$DNS_IP" != "$SERVER_IP" ]; then
    warn "$DOMAIN şu an ${DNS_IP:-hiçbir IP}'yi gösteriyor, bu sunucu $SERVER_IP. DNS kaydını (A kaydı) bu IP'ye yönlendirin."
  fi

  info "SSL sertifikası alınıyor…"
  apt-get install -y -qq certbot python3-certbot-nginx >/dev/null
  if [ -n "$EMAIL" ]; then CERT_MAIL=(-m "$EMAIL"); else CERT_MAIL=(--register-unsafely-without-email); fi
  if certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect "${CERT_MAIL[@]}" >/dev/null 2>&1; then
    ok "SSL hazır (otomatik yenilenir)"
    BASE_URL="https://$DOMAIN"
  else
    warn "SSL alınamadı (DNS henüz bu sunucuyu göstermiyor olabilir). DNS düzelince: certbot --nginx -d $DOMAIN"
    BASE_URL="http://$DOMAIN"
  fi
  # Kurulumu bitmiş panele sonradan alan adı bağlandıysa Steam girişi yeni adrese dönsün
  if grep -q '"installed": true' "$CONFIG_FILE"; then
    (cd "$APP_DIR" && node src/cli.js set-url "$BASE_URL" >/dev/null 2>&1) && ok "Panel adresi güncellendi: $BASE_URL" || warn "Panel adresi güncellenemedi; Ayarlar > Genel'den $BASE_URL yazın."
  fi
  # Panel artık sadece nginx üzerinden açılsın (port dışarıya kapalı)
  set_host "127.0.0.1"
  pm2 restart "$APP_NAME" --update-env >/dev/null
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then ufw delete allow "$PORT/tcp" >/dev/null 2>&1 || true; fi
fi
if [ -z "$BASE_URL" ]; then
  PUBLIC_IP="$(curl -s --max-time 5 https://api.ipify.org || true)"
  [ -n "$PUBLIC_IP" ] || PUBLIC_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
  BASE_URL="http://${PUBLIC_IP:-SUNUCU_IP}:$PORT"
fi

# ── 10. Sonuç ──
grep -q '"installed": true' "$CONFIG_FILE" && INSTALLED=1 || INSTALLED=0
echo
echo -e "${c_gold}══════════════════════════════════════════════════════════════${c_off}"
if [ "$INSTALLED" -eq 0 ]; then
  TOKEN="$(node -p "require('$CONFIG_FILE').setupToken")"
  echo -e "  ${c_green}Kurulum hazır!${c_off} Şimdi tarayıcıda şu adresi aç:"
  echo
  echo -e "     ${c_gold}$BASE_URL/setup?token=$TOKEN${c_off}"
  echo
  echo "  Sihirbazda sırayla: veritabanı bilgileri → sunucu IP / RCON portu / RCON şifresi"
  echo "  → panel adı → 'Steam ile giriş' (giren hesap süper admin olur)."
  echo -e "  ${c_dim}Bu bağlantıyı kimseyle paylaşma: kurulumu bitiren kişi panelin sahibi olur.${c_off}"
else
  echo -e "  ${c_green}Panel güncellendi ve çalışıyor:${c_off} ${c_gold}$BASE_URL${c_off}"
fi
echo -e "${c_gold}══════════════════════════════════════════════════════════════${c_off}"
echo
echo "  Faydalı komutlar:"
echo "    pm2 logs $APP_NAME           → canlı log"
echo "    pm2 restart $APP_NAME        → yeniden başlat"
echo "    bash update.sh               → yeni sürümü yükledikten sonra güncelle"
echo "    node src/cli.js add-admin <Steam64ID>   → panele giremezsen süper admin ekle"
echo
