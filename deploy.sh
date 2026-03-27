#!/usr/bin/env bash
# deploy.sh — Automatyczny setup SecureChat na serwerze Linux
# Użycie: bash deploy.sh [twoja-domena-lub-IP]
#   lub:  curl -fsSL https://raw.githubusercontent.com/owocarz/n8n-claude/claude/secure-mobile-web-app-O36it/deploy.sh | bash -s twoja-domena
set -euo pipefail

DOMAIN="${1:-localhost}"
echo ""
echo "╔══════════════════════════════════════════════╗"
echo "║        SecureChat — Automatyczny Deploy       ║"
echo "╚══════════════════════════════════════════════╝"
echo "  Domena: $DOMAIN"
echo ""

# ── 0. Instaluj Docker jeśli brak ────────────────────────────
if ! command -v docker &>/dev/null; then
  echo "[0/4] Docker nie znaleziony — instaluję..."
  curl -fsSL https://get.docker.com | sh
  systemctl enable docker
  systemctl start docker
  echo "  → Docker zainstalowany"
else
  echo "[0/4] Docker OK ($(docker --version | cut -d' ' -f3 | tr -d ','))"
fi

# Instaluj git jeśli brak
if ! command -v git &>/dev/null; then
  apt-get update -qq && apt-get install -y -qq git
fi

# Klonuj repo jeśli uruchomiony przez curl (nie z katalogu projektu)
if [ ! -f "docker-compose.yml" ]; then
  echo "  → Klonuję repozytorium..."
  git clone -b claude/secure-mobile-web-app-O36it \
    https://github.com/owocarz/n8n-claude.git /opt/securechat
  cd /opt/securechat
fi

# ── 1. Generuj klucze JWT ────────────────────────────────────
echo "[1/4] Generowanie kluczy JWT (RSA 2048)..."
openssl genrsa -out /tmp/jwt_private.pem 2048 2>/dev/null
openssl rsa -in /tmp/jwt_private.pem -pubout -out /tmp/jwt_public.pem 2>/dev/null

# ── 2. Generuj certyfikaty TLS ───────────────────────────────
echo "[2/4] Generowanie certyfikatów TLS..."
mkdir -p nginx/certs
if [ "$DOMAIN" = "localhost" ]; then
  openssl req -x509 -newkey rsa:4096 \
    -keyout nginx/certs/privkey.pem \
    -out nginx/certs/fullchain.pem \
    -days 365 -nodes \
    -subj "/CN=$DOMAIN/O=SecureChat/C=PL" 2>/dev/null
  echo "  → Self-signed cert dla $DOMAIN"
else
  echo "  → Dla domeny produkcyjnej użyj Let's Encrypt:"
  echo "     certbot certonly --standalone -d $DOMAIN"
  echo "     Następnie skopiuj: /etc/letsencrypt/live/$DOMAIN/fullchain.pem"
  echo "                        /etc/letsencrypt/live/$DOMAIN/privkey.pem"
  echo "     do katalogu nginx/certs/"
  echo "  → Na razie tworzę self-signed (zmień po instalacji certbot)..."
  openssl req -x509 -newkey rsa:4096 \
    -keyout nginx/certs/privkey.pem \
    -out nginx/certs/fullchain.pem \
    -days 365 -nodes \
    -subj "/CN=$DOMAIN/O=SecureChat/C=PL" 2>/dev/null
fi

# ── 3. Generuj .env ──────────────────────────────────────────
echo "[3/4] Generowanie .env z losowymi hasłami..."
PG_PASS=$(openssl rand -base64 32 | tr -dc 'a-zA-Z0-9' | head -c 40)
REDIS_PASS=$(openssl rand -base64 32 | tr -dc 'a-zA-Z0-9' | head -c 40)
TURN_PASS=$(openssl rand -base64 32 | tr -dc 'a-zA-Z0-9' | head -c 40)

JWT_PRIVATE=$(awk '{printf "%s\\n", $0}' /tmp/jwt_private.pem)
JWT_PUBLIC=$(awk '{printf "%s\\n", $0}' /tmp/jwt_public.pem)

cat > .env << EOF
POSTGRES_PASSWORD=${PG_PASS}
REDIS_PASSWORD=${REDIS_PASS}
JWT_PRIVATE_KEY="${JWT_PRIVATE}"
JWT_PUBLIC_KEY="${JWT_PUBLIC}"
ALLOWED_ORIGINS=https://${DOMAIN}
TURN_REALM=${DOMAIN}
TURN_USER=turnuser
TURN_PASS=${TURN_PASS}
VITE_TURN_URL=turn:${DOMAIN}:3478
VITE_TURN_USER=turnuser
VITE_TURN_PASS=${TURN_PASS}
EOF

rm -f /tmp/jwt_private.pem /tmp/jwt_public.pem

echo ""
echo "  ZAPISZ TE HASŁA (nie będą widoczne ponownie):"
echo "  ┌─────────────────────────────────────────────┐"
echo "  │ PostgreSQL: ${PG_PASS}"
echo "  │ Redis:      ${REDIS_PASS}"
echo "  │ TURN:       ${TURN_PASS}"
echo "  └─────────────────────────────────────────────┘"
echo ""

# ── 4. Docker Compose build & up ────────────────────────────
echo "[4/4] Budowanie i uruchamianie kontenerów..."
docker compose build --no-cache
docker compose up -d

echo ""
echo "=== GOTOWE ==="
echo "Aplikacja działa pod adresem: https://${DOMAIN}"
echo ""
echo "Aby zobaczyć logi:    docker compose logs -f"
echo "Aby zatrzymać:        docker compose down"
echo "Aby zrestartować:     docker compose restart"
