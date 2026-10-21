#!/usr/bin/env bash
# ArmaPanel — güncelleme
# Yeni sürümün dosyalarını panel klasörünün üzerine kopyaladıktan sonra çalıştır:
#   sudo bash update.sh
# config/ klasörüne dokunma: veritabanı bağlantısı ve gizli anahtarlar orada.
set -euo pipefail
APP_NAME="armapanel"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

[ -f config/config.json ] || echo "! config/config.json yok — panel ilk kez kuruluyorsa 'sudo bash install.sh' çalıştırın."

echo "▶ Bağımlılıklar güncelleniyor…"
if [ -f package-lock.json ]; then
  npm ci --omit=dev --no-audit --no-fund --loglevel=error
else
  npm install --omit=dev --no-audit --no-fund --loglevel=error
fi

echo "▶ Panel yeniden başlatılıyor…"
if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
  pm2 restart "$APP_NAME" --update-env >/dev/null
else
  pm2 start "$APP_DIR/src/server.js" --name "$APP_NAME" --cwd "$APP_DIR" --time --max-memory-restart 400M >/dev/null
fi
pm2 save >/dev/null
echo "✔ Güncellendi. Sürüm: $(node -p "require('./package.json').version")"
