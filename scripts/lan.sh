#!/usr/bin/env bash
# Mode réseau local (option --lan) : à sourcer depuis compose.sh ou dev.sh.
# Expose le frontend HTTP (:3001) et le proxy HTTPS (:3443, requis pour le micro
# et le Mode Jarvis hors localhost) sur toutes les interfaces, génère un certificat
# local via mkcert (ou openssl en repli) et met à jour CORS_ORIGINS.

detect_lan_ip() {
  local ip=''
  if command -v ip >/dev/null 2>&1; then
    ip="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit }}')"
  fi
  if [[ -z "$ip" ]] && command -v hostname >/dev/null 2>&1; then
    ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  fi
  printf '%s' "$ip"
}

ensure_lan_tls_certs() {
  local root_dir="${1:-$(pwd)}"
  local certs_dir="$root_dir/.certs"
  local cert_file="$certs_dir/lan-cert.pem"
  local key_file="$certs_dir/lan-key.pem"
  local ca_out="$certs_dir/clair-lan-ca.crt"
  local stamp_file="$certs_dir/.san_hosts"
  local short_host=''
  if command -v hostname >/dev/null 2>&1; then
    short_host="$(hostname -s 2>/dev/null || true)"
  fi

  local san_spec="$LAN_IP localhost 127.0.0.1"
  if [[ -n "$short_host" && "$short_host" != "localhost" ]]; then
    san_spec="$san_spec ${short_host}.local"
  fi

  mkdir -p "$certs_dir"

  if [[ -s "$cert_file" && -s "$key_file" && -s "$ca_out" && -f "$stamp_file" ]] \
    && [[ "$(cat "$stamp_file" 2>/dev/null || true)" == "$san_spec" ]]; then
    return 0
  fi

  if command -v mkcert >/dev/null 2>&1; then
    local caroot
    caroot="$(mkcert -CAROOT)"
    # Crée la CA locale mkcert si elle n'existe pas encore (sans sudo forcé)
    if [[ ! -s "$caroot/rootCA.pem" ]]; then
      TRUST_STORES=none mkcert -install >/dev/null 2>&1 || true
    fi
    # shellcheck disable=SC2086
    mkcert -cert-file "$cert_file" -key-file "$key_file" $san_spec >/dev/null 2>&1
    if [[ -s "$caroot/rootCA.pem" ]]; then
      cp "$caroot/rootCA.pem" "$ca_out"
    else
      cp "$cert_file" "$ca_out"
    fi
  elif command -v openssl >/dev/null 2>&1; then
    local san_ext="IP:${LAN_IP},IP:127.0.0.1,DNS:localhost"
    if [[ -n "$short_host" && "$short_host" != "localhost" ]]; then
      san_ext="${san_ext},DNS:${short_host}.local"
    fi
    openssl req -x509 -nodes -newkey rsa:2048 -days 825 \
      -subj "/CN=monClair LAN (${LAN_IP})" \
      -addext "subjectAltName=${san_ext}" \
      -keyout "$key_file" \
      -out "$cert_file" >/dev/null 2>&1
    cp "$cert_file" "$ca_out"
  else
    echo "Erreur : ni mkcert ni openssl ne sont disponibles pour générer le certificat HTTPS LAN." >&2
    return 1
  fi

  # Garde-fou de sécurité : ne jamais exposer de clé privée dans clair-lan-ca.crt
  if grep -q "PRIVATE KEY" "$ca_out"; then
    rm -f "$ca_out"
    echo "Erreur de sécurité : clé privée détectée dans le certificat public CA." >&2
    return 1
  fi

  chmod 600 "$key_file"
  chmod 644 "$cert_file" "$ca_out"
  printf '%s' "$san_spec" > "$stamp_file"
}

enable_lan_mode() {
  LAN_IP="${LAN_IP:-$(detect_lan_ip)}"
  if [[ -z "$LAN_IP" ]]; then
    echo "Adresse IP locale introuvable; définissez LAN_IP=192.168.x.y." >&2
    exit 1
  fi
  HTTPS_PORT="${HTTPS_PORT:-3443}"
  LAN_URL="http://$LAN_IP:3001"
  LAN_HTTPS_URL="https://$LAN_IP:$HTTPS_PORT"
  local local_https_url="https://localhost:$HTTPS_PORT"
  local loopback_https_url="https://127.0.0.1:$HTTPS_PORT"
  local mdns_http_url=''
  local mdns_https_url=''
  local short_host=''
  if command -v hostname >/dev/null 2>&1; then
    short_host="$(hostname -s 2>/dev/null || true)"
  fi
  if [[ -n "$short_host" && "$short_host" != "localhost" ]]; then
    mdns_http_url="http://${short_host}.local:3001"
    mdns_https_url="https://${short_host}.local:$HTTPS_PORT"
  fi

  # Ajoute les origines LAN HTTP et HTTPS aux origines déjà configurées (environnement ou .env).
  CORS_ORIGINS="$(python3 - "$LAN_URL" "$LAN_HTTPS_URL" "$local_https_url" "$loopback_https_url" "$mdns_http_url" "$mdns_https_url" <<'PY'
import json
import os
import sys
from pathlib import Path

raw = os.environ.get('CORS_ORIGINS')
env_path = Path(os.environ.get('CLAIR_ENV_FILE') or (Path.home() / '.secrets' / '.env'))
if raw is None and env_path.is_file():
    for line in env_path.read_text(encoding='utf-8').splitlines():
        key, sep, value = line.partition('=')
        if sep and key.strip() == 'CORS_ORIGINS':
            raw = value
value = (raw or '').strip()
if len(value) >= 2 and value[0] == value[-1] and value[0] in '\'"':
    value = value[1:-1].strip()
origins = json.loads(value) if value.startswith('[') else [item.strip() for item in value.split(',') if item.strip()]
origins = origins or ['http://localhost:3001', 'http://127.0.0.1:3001']
for extra in sys.argv[1:]:
    if extra and extra not in origins:
        origins.append(extra)
print(json.dumps(origins))
PY
)"
  export LAN_IP HTTPS_PORT LAN_URL LAN_HTTPS_URL CORS_ORIGINS
  export WEB_BIND=0.0.0.0
  export ALLOWED_DEV_ORIGINS="$LAN_IP"
}
