#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_dir"

HERMES_IMAGE="nousresearch/hermes-agent"
HERMES_DOCKERFILE="$repo_dir/hermes/Dockerfile"

usage() {
  cat <<'EOF'
Usage : ./scripts/update.sh [cible...] [options]

Met à jour en sécurité les composants Docker du projet sans toucher aux données
ni aux lockfiles applicatifs (requirements.lock.txt / package-lock.json).

Cibles (défaut : all) :
  all            Met à jour Hermes, les images tierces et les images de base app
  hermes         Met à jour nousresearch/hermes-agent (digest SHA-256 + patch monClair)
  images         Met à jour les images tierces (SearXNG, PostgreSQL 17.x, Caddy 2.x)
  app            Reconstruit clair-api et clair-web avec --pull (sécurité Python/Node)

Options :
  --check        Vérifie les mises à jour disponibles sans rien modifier ni redémarrer
  --no-restart   Télécharge et reconstruit sans redémarrer les conteneurs
  --verify       Exécute ./scripts/verify_hermes_e2e.sh après mise à jour d'Hermes
  --lan, --https Inclut le proxy HTTPS Caddy (clair-https) et le mode LAN
  -h, --help     Affiche cette aide

Exemples :
  ./scripts/update.sh --check
  ./scripts/update.sh hermes --verify
  ./scripts/update.sh all --lan
EOF
}

check_only=false
no_restart=false
verify_hermes=false
lan_flag=()
targets=()

for arg in "$@"; do
  case "$arg" in
    -h|--help)
      usage
      exit 0
      ;;
    --check)
      check_only=true
      ;;
    --no-restart)
      no_restart=true
      ;;
    --verify)
      verify_hermes=true
      ;;
    --lan|--https)
      lan_flag=(--lan)
      ;;
    all|hermes|images|app)
      targets+=("$arg")
      ;;
    *)
      echo "Erreur : option ou cible inconnue : $arg" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ ${#targets[@]} -eq 0 ]]; then
  targets=(all)
fi

want_hermes=false
want_images=false
want_app=false
for t in "${targets[@]}"; do
  case "$t" in
    all)
      want_hermes=true
      want_images=true
      want_app=true
      ;;
    hermes) want_hermes=true ;;
    images) want_images=true ;;
    app)    want_app=true ;;
  esac
done

if ! command -v docker >/dev/null 2>&1; then
  echo "Erreur : docker est introuvable dans le PATH." >&2
  exit 1
fi

compose() {
  "$repo_dir/scripts/compose.sh" ${lan_flag[@]+"${lan_flag[@]}"} "$@"
}

image_id() {
  docker image inspect --format='{{.Id}}' "$1" 2>/dev/null || true
}

running_container_image_id() {
  local svc="$1"
  local cid
  cid="$(compose ps -q "$svc" 2>/dev/null | head -n 1 || true)"
  if [[ -n "$cid" ]]; then
    docker inspect --format='{{.Image}}' "$cid" 2>/dev/null || true
  fi
}

read_hermes_digest() {
  python3 - "$HERMES_DOCKERFILE" "$HERMES_IMAGE" <<'PY'
import re
import sys
from pathlib import Path

dockerfile = Path(sys.argv[1]).read_text(encoding="utf-8")
image = re.escape(sys.argv[2])
m = re.search(rf"^FROM\s+{image}@(sha256:[0-9a-f]{{64}})\s*$", dockerfile, re.MULTILINE)
if not m:
    sys.exit(1)
print(m.group(1))
PY
}

write_hermes_digest() {
  local new_digest="$1"
  python3 - "$HERMES_DOCKERFILE" "$HERMES_IMAGE" "$new_digest" <<'PY'
import re
import sys
from pathlib import Path

path = Path(sys.argv[1])
image = sys.argv[2]
new_digest = sys.argv[3]
content = path.read_text(encoding="utf-8")
pattern = rf"^FROM\s+{re.escape(image)}@sha256:[0-9a-f]{{64}}\s*$"
updated, count = re.subn(pattern, f"FROM {image}@{new_digest}", content, count=1, flags=re.MULTILINE)
if count != 1:
    raise SystemExit(f"Impossible de mettre à jour la ligne FROM dans {path} ({count} correspondance).")
path.write_text(updated, encoding="utf-8")
PY
}

updated_services=()
hermes_updated=false

update_hermes() {
  echo ""
  echo "=== [Hermes] Vérification de $HERMES_IMAGE ==="
  local current_digest
  if ! current_digest="$(read_hermes_digest)"; then
    echo "Erreur : ligne FROM $HERMES_IMAGE@sha256:... introuvable dans $HERMES_DOCKERFILE" >&2
    return 1
  fi
  echo "Digest actuel  : $current_digest"

  docker pull "$HERMES_IMAGE:latest" >/dev/null
  local repo_digest
  repo_digest="$(docker image inspect --format='{{index .RepoDigests 0}}' "$HERMES_IMAGE:latest" 2>/dev/null || true)"
  local latest_digest="${repo_digest#*@}"
  if [[ ! "$latest_digest" =~ ^sha256:[0-9a-f]{64}$ ]]; then
    echo "Erreur : impossible de lire le digest distant de $HERMES_IMAGE:latest ($repo_digest)." >&2
    return 1
  fi
  echo "Digest distant : $latest_digest"

  if [[ "$current_digest" == "$latest_digest" ]]; then
    echo "-> Hermes est déjà à jour."
    return 0
  fi

  if [[ "$check_only" == true ]]; then
    echo "-> Mise à jour disponible pour Hermes ($current_digest -> $latest_digest)."
    return 0
  fi

  local backup_file
  backup_file="$(mktemp)"
  cp "$HERMES_DOCKERFILE" "$backup_file"

  echo "-> Mise à jour du digest dans hermes/Dockerfile..."
  write_hermes_digest "$latest_digest"

  echo "-> Reconstruction de clair-hermes (vérification du patch mission_context)..."
  if ! compose build --no-cache clair-hermes; then
    echo "Erreur : le build de clair-hermes a échoué (le patch hermes/apply_mission_context_patch.py doit probablement être adapté)." >&2
    echo "-> Rollback automatique de hermes/Dockerfile vers $current_digest." >&2
    mv "$backup_file" "$HERMES_DOCKERFILE"
    return 1
  fi

  rm -f "$backup_file"
  hermes_updated=true
  updated_services+=(clair-hermes)
  echo "-> clair-hermes reconstruit avec succès."
}

update_third_party_images() {
  echo ""
  echo "=== [Images tierces] Vérification (SearXNG, PostgreSQL 17.x${lan_flag:+, Caddy 2.x}) ==="
  local pairs=(
    "clair-searxng|searxng/searxng:latest"
    "clair-db|postgres:17-alpine"
  )
  if [[ ${#lan_flag[@]} -gt 0 ]]; then
    pairs+=("clair-https|caddy:2-alpine")
  fi

  local pair svc img before after running_img
  for pair in "${pairs[@]}"; do
    svc="${pair%%|*}"
    img="${pair#*|}"
    before="$(image_id "$img")"
    running_img="$(running_container_image_id "$svc")"
    docker pull "$img" >/dev/null
    after="$(image_id "$img")"
    if [[ "$before" != "$after" || ( -n "$running_img" && "$running_img" != "$after" ) ]]; then
      if [[ "$check_only" == true ]]; then
        echo "-> Mise à jour disponible pour $svc ($img)."
      else
        echo "-> Nouvelle image détectée pour $svc ($img)."
        updated_services+=("$svc")
      fi
    else
      echo "-> $svc ($img) est déjà à jour."
    fi
  done
}

update_app_base_images() {
  echo ""
  echo "=== [App] Vérification des images de base (Python 3.12 / Node 24) ==="
  local api_before api_after web_before web_after
  api_before="$(image_id "python:3.12-slim")"
  web_before="$(image_id "node:24-bookworm-slim")"

  docker pull "python:3.12-slim" >/dev/null
  docker pull "node:24-bookworm-slim" >/dev/null

  api_after="$(image_id "python:3.12-slim")"
  web_after="$(image_id "node:24-bookworm-slim")"

  local need_api=false
  local need_web=false
  [[ "$api_before" != "$api_after" ]] && need_api=true
  [[ "$web_before" != "$web_after" ]] && need_web=true

  if [[ "$need_api" == false && "$need_web" == false ]]; then
    echo "-> Les images de base python:3.12-slim et node:24-bookworm-slim sont déjà à jour."
    return 0
  fi

  if [[ "$check_only" == true ]]; then
    [[ "$need_api" == true ]] && echo "-> Mise à jour de base disponible pour clair-api (python:3.12-slim)."
    [[ "$need_web" == true ]] && echo "-> Mise à jour de base disponible pour clair-web (node:24-bookworm-slim)."
    return 0
  fi

  local to_build=()
  [[ "$need_api" == true ]] && to_build+=(clair-api)
  [[ "$need_web" == true ]] && to_build+=(clair-web)

  echo "-> Reconstruction de : ${to_build[*]}"
  compose build --pull "${to_build[@]}"
  updated_services+=("${to_build[@]}")
}

if [[ "$want_hermes" == true ]]; then
  update_hermes
fi
if [[ "$want_images" == true ]]; then
  update_third_party_images
fi
if [[ "$want_app" == true ]]; then
  update_app_base_images
fi

echo ""
if [[ "$check_only" == true ]]; then
  echo "Vérification terminée (mode --check : aucun fichier modifié, aucun conteneur redémarré)."
  exit 0
fi

if [[ ${#updated_services[@]} -eq 0 ]]; then
  echo "Tout est déjà à jour. Aucun redémarrage nécessaire."
  exit 0
fi

echo "Services mis à jour : ${updated_services[*]}"

if [[ "$no_restart" == true ]]; then
  echo "Option --no-restart active : pensez à redémarrer avec ./scripts/compose.sh ${lan_flag[*]+"${lan_flag[*]} "}up -d"
  exit 0
fi

echo "-> Sauvegarde préalable (PostgreSQL + Finance) avant redémarrage..."
if [[ -x "$repo_dir/scripts/backup.sh" ]]; then
  "$repo_dir/scripts/backup.sh" || true
fi

echo "-> Redémarrage de la stack Docker pour appliquer les mises à jour..."
# scripts/compose.sh exécute `down --remove-orphans` avant `up`, donc on relance
# l'ensemble des services qui tournaient (ou toute la stack si aucun ne tournait).
running_services=()
while IFS= read -r svc; do
  [[ -n "$svc" ]] && running_services+=("$svc")
done < <(compose ps --status running --services 2>/dev/null || true)

if [[ ${#running_services[@]} -gt 0 ]]; then
  restart_targets=("${running_services[@]}")
  for svc in "${updated_services[@]}"; do
    found=false
    for existing in "${restart_targets[@]}"; do
      [[ "$existing" == "$svc" ]] && found=true && break
    done
    [[ "$found" == false ]] && restart_targets+=("$svc")
  done
  compose up -d --wait "${restart_targets[@]}"
else
  compose up -d --wait
fi

if [[ "$verify_hermes" == true && "$hermes_updated" == true ]]; then
  echo "-> Validation bout-en-bout d'Hermes..."
  "$repo_dir/scripts/verify_hermes_e2e.sh"
fi

echo "Mise à jour terminée avec succès."
