#!/usr/bin/env bash
set -euo pipefail
repo_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_dir"
export BUILDX_CONFIG="${BUILDX_CONFIG:-$repo_dir/../.cache/buildx}"
export CLAIR_MCP_URL="${CLAIR_MCP_URL:-http://clair-api:8001/api/hermes/mcp}"
mkdir -p "$repo_dir/data/finance_backups"
if command -v setfacl >/dev/null 2>&1; then
  chmod 0700 "$repo_dir/data/finance_backups" 2>/dev/null || true
  setfacl -m u:10001:rwx,d:u:10001:rwx "$repo_dir/data/finance_backups" 2>/dev/null || chmod 1777 "$repo_dir/data/finance_backups" 2>/dev/null || true
  if [[ -f "$repo_dir/ai_models.yaml" ]]; then
    setfacl -m u:10001:rw "$repo_dir/ai_models.yaml" 2>/dev/null || chmod 0666 "$repo_dir/ai_models.yaml" 2>/dev/null || true
  fi
else
  chmod 1777 "$repo_dir/data/finance_backups" 2>/dev/null || true
  if [[ -f "$repo_dir/ai_models.yaml" ]]; then
    chmod 0666 "$repo_dir/ai_models.yaml" 2>/dev/null || true
  fi
fi
# shellcheck source=scripts/env_file.sh
source "$repo_dir/scripts/env_file.sh"
resolve_clair_env_file "$repo_dir"
if [[ -f "$CLAIR_ENV_FILE" && ( -z "${SEARXNG_SECRET:-}" || -z "${HERMES_API_KEY:-}" ) ]]; then
  python3 - "$CLAIR_ENV_FILE" <<'PY'
from pathlib import Path
import secrets
import sys

target = Path(sys.argv[1])
contents = target.read_bytes()
newline = b'\r\n' if b'\r\n' in contents else b'\n'
lines = contents.splitlines(keepends=True)
changed = False

def ensure_secret(key_name: bytes, token_bytes: int, placeholders: tuple[bytes, ...] = ()) -> None:
  global contents, lines, changed
  for index, line in enumerate(lines):
    key, separator, value = line.partition(b'=')
    if separator and key.strip() == key_name:
      clean = value.strip().strip(b"'\"")
      if clean and clean not in placeholders:
        return
      ending = b'\r\n' if line.endswith(b'\r\n') else b'\n'
      lines[index] = key_name + b'=' + secrets.token_hex(token_bytes).encode() + ending
      changed = True
      return
  if lines and not lines[-1].endswith((b'\n', b'\r')):
    lines[-1] += newline
  lines.append(key_name + b'=' + secrets.token_hex(token_bytes).encode() + newline)
  changed = True

ensure_secret(b'SEARXNG_SECRET', 32)
ensure_secret(b'HERMES_API_KEY', 24, placeholders=(b'replace-with-hermes-gateway-key',))
if changed:
  target.write_bytes(b''.join(lines))
PY
fi
lan_mode=false
args=()
for arg in "$@"; do
  case "$arg" in
    --lan|--https) lan_mode=true ;;
    *) args+=("$arg") ;;
  esac
done
set -- ${args[@]+"${args[@]}"}
if [[ "$lan_mode" == true ]]; then
  # shellcheck source=scripts/lan.sh
  source "$repo_dir/scripts/lan.sh"
  enable_lan_mode
  ensure_lan_tls_certs "$repo_dir"
fi
compose_files=()
if [[ -f "$CLAIR_ENV_FILE" ]]; then
  compose_files+=(--env-file "$CLAIR_ENV_FILE")
fi
compose_files+=(-f compose.yaml)
if [[ "$lan_mode" == true ]]; then
  compose_files+=(-f compose.https.yaml)
fi
if [[ "${1:-}" == dev ]]; then
  compose_files+=(-f compose.dev.yaml)
  shift
  dev_has_no_build=false
  for dev_arg in "$@"; do
    if [[ "$dev_arg" == "--no-build" ]]; then
      dev_has_no_build=true
      break
    fi
  done
  if [[ "$dev_has_no_build" == true ]]; then
    set -- up --renew-anon-volumes "$@"
  else
    set -- up --build --renew-anon-volumes "$@"
  fi
fi
if [[ -z "${CLOUD_CA_BUNDLE:-}" && -n "${SSL_CERT_FILE:-}" ]]; then
  export CLOUD_CA_BUNDLE="$SSL_CERT_FILE"
fi
if [[ -n "${CLOUD_CA_BUNDLE:-}" ]]; then
  if [[ ! -r "$CLOUD_CA_BUNDLE" ]]; then
    echo 'Le bundle CA configuré est introuvable ou illisible.' >&2
    exit 1
  fi
  # Certains clouds ne publient le nom du proxy que dans le réseau de l'hôte.
  # Ne transmet que son hostname et son IP aux entrées hosts des conteneurs.
  if [[ -n "${HTTPS_PROXY:-${HTTP_PROXY:-}}" && -z "${CLOUD_PROXY_IP:-}" ]]; then
    read -r CLOUD_PROXY_HOST CLOUD_PROXY_IP < <(python3 - <<'PY'
import os
import socket
from urllib.parse import urlsplit

host = urlsplit(os.environ.get('HTTPS_PROXY') or os.environ.get('HTTP_PROXY', '')).hostname
if host:
    print(host, socket.gethostbyname(host))
PY
)
    export CLOUD_PROXY_HOST CLOUD_PROXY_IP
  fi
  compose_files+=(-f compose.cloud.yaml)
fi
print_site_link() {
  local site_url='http://localhost:3001'
  printf '\nmonClair — ouvrir le site : '
  if [[ -t 1 ]]; then
    # OSC 8 rend le lien cliquable dans les terminaux compatibles.
    printf '\033]8;;%s\033\\%s\033]8;;\033\\\n' "$site_url" "$site_url"
  else
    printf '%s\n' "$site_url"
  fi
  if [[ -n "${LAN_HTTPS_URL:-}" ]]; then
    printf 'Réseau local HTTPS (Micro & Jarvis) : %s\n' "$LAN_HTTPS_URL"
    printf 'Réseau local HTTP  (sans micro)     : %s\n' "${LAN_URL:-}"
  elif [[ -n "${LAN_URL:-}" ]]; then
    printf 'Réseau local (autres machines) : %s\n' "$LAN_URL"
  fi
  printf 'Ctrl+clic sur le lien pour ouvrir le navigateur.\n'
}

link_timing=after
case "${1:-}" in
  up)
    link_timing=before
    for arg in "$@"; do
      case "$arg" in
        -d|--detach|--detach=true|--wait|--wait=true) link_timing=after ;;
      esac
    done
    ;;
  start|restart|quick-restart)
    for arg in "$@"; do
      case "$arg" in
        -a|--attach|--attach=true) link_timing=before ;;
      esac
    done
    ;;
  *) exec docker compose "${compose_files[@]}" "$@" ;;
esac

for arg in "$@"; do
  case "$arg" in
    -h|--help) exec docker compose "${compose_files[@]}" "$@" ;;
  esac
done

is_registry_unreachable() {
  if [[ -n "${HTTPS_PROXY:-${HTTP_PROXY:-}}" ]]; then
    return 1
  fi
  ! python3 -c "import socket; socket.create_connection(('registry-1.docker.io', 443), 2).close()" >/dev/null 2>&1
}

local_build_images_exist() {
  docker image inspect tchataiperso-clair-api tchataiperso-clair-web tchataiperso-clair-hermes >/dev/null 2>&1
}

if [[ "${1:-}" == quick-restart ]]; then
  shift
  qr_no_build=false
  qr_services=()
  for arg in "$@"; do
    case "$arg" in
      --no-build|--offline) qr_no_build=true ;;
      *) qr_services+=("$arg") ;;
    esac
  done
  if [[ ${#qr_services[@]} -eq 0 ]]; then
    qr_services=(clair-api clair-web)
  fi
  if [[ "$qr_no_build" == true ]]; then
    docker compose "${compose_files[@]}" restart "${qr_services[@]}"
  else
    if ! docker compose "${compose_files[@]}" build "${qr_services[@]}"; then
      if is_registry_unreachable && local_build_images_exist; then
        echo "⚠️  Mode hors-ligne détecté : reconstruction Docker impossible sans réseau." >&2
        echo "   Redémarrage des services ciblés sans rebuild." >&2
        docker compose "${compose_files[@]}" restart "${qr_services[@]}"
        print_site_link
        exit 0
      else
        exit 1
      fi
    fi
    docker compose "${compose_files[@]}" up -d --no-build --no-deps --force-recreate --wait "${qr_services[@]}"
  fi
  print_site_link
  exit 0
fi

if [[ "${1:-}" == up ]]; then
  wants_build=false
  for arg in "$@"; do
    if [[ "$arg" == "--build" ]]; then
      wants_build=true
      break
    fi
  done

  if [[ "$wants_build" == true ]]; then
    offline_fallback=false
    if ! docker compose "${compose_files[@]}" build; then
      if is_registry_unreachable && local_build_images_exist; then
        echo "⚠️  Mode hors-ligne détecté : reconstruction Docker impossible sans réseau." >&2
        echo "   Démarrage avec les images locales existantes (--no-build --pull never)." >&2
        offline_fallback=true
      else
        exit 1
      fi
    fi

    # Le build ayant déjà réussi (ou repli hors-ligne activé), remplacer `--build` en place
    # (avant tout nom de service positionnel) pour éviter un second build dans `up`.
    has_pull_flag=false
    for arg in "$@"; do
      case "$arg" in
        --pull|--pull=*) has_pull_flag=true ;;
      esac
    done
    rewritten_args=()
    for arg in "$@"; do
      if [[ "$arg" == "--build" ]]; then
        rewritten_args+=(--no-build)
        if [[ "$offline_fallback" == true && "$has_pull_flag" == false ]]; then
          rewritten_args+=(--pull never)
        fi
      else
        rewritten_args+=("$arg")
      fi
    done
    set -- "${rewritten_args[@]}"
  fi

  docker compose "${compose_files[@]}" down --remove-orphans
fi

if [[ "$link_timing" == before ]]; then
  # En mode attaché, conserver les logs et la gestion des signaux de Compose.
  print_site_link
  exec docker compose "${compose_files[@]}" "$@"
fi

docker compose "${compose_files[@]}" "$@"
print_site_link
