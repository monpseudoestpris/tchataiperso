#!/usr/bin/env bash
# Sauvegarde automatisée et sécurisée de clAIr (PostgreSQL + tables utilisateur Finance + entrepôt optionnel).
# N'affiche jamais aucun secret ni variable d'environnement.
set -euo pipefail

repo_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_dir"

with_warehouse=false
keep_pg=14
backup_root="$repo_dir/data/backups"
pg_dir="$backup_root/postgres"

usage() {
  cat <<'EOF'
Usage : ./scripts/backup.sh [options]

Options :
  --with-warehouse   Crée également un instantané SQLite à chaud de finance_warehouse.db (~4 Go)
  --keep N           Nombre de dumps PostgreSQL conservés en rotation (défaut : 14)
  -h, --help         Affiche cette aide
EOF
}

for arg in "$@"; do
  case "$arg" in
    --with-warehouse)
      with_warehouse=true
      ;;
    --keep=*)
      keep_pg="${arg#--keep=}"
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Option inconnue : $arg" >&2
      usage >&2
      exit 2
      ;;
  esac
done

umask 077
mkdir -p "$pg_dir" "$repo_dir/data/finance_backups"
stamp="$(date -u +%Y-%m-%d_%H%M%S)"

echo "-> [backup] Démarrage de la sauvegarde ($stamp)..."

# 1. Dump PostgreSQL (format custom compressé, sans exposer de mots de passe)
db_container="$(docker ps --format '{{.Names}}' 2>/dev/null | grep -E '(^|[-_])clair-db([-_][0-9]+)?$' | head -n 1 || true)"
if [[ -n "$db_container" ]]; then
  pg_dump_file="$pg_dir/clair_pg_${stamp}.dump"
  pg_tmp_file="${pg_dump_file}.tmp"
  if docker exec "$db_container" sh -c 'pg_dump -U "${POSTGRES_USER:-clair}" -d "${POSTGRES_DB:-clair}" --format=custom --compress=6' > "$pg_tmp_file" 2>/dev/null; then
    chmod 0600 "$pg_tmp_file" 2>/dev/null || true
    mv "$pg_tmp_file" "$pg_dump_file"
    echo "   [OK] PostgreSQL sauvegardé : $(basename "$pg_dump_file")"
    # Rotation des dumps PostgreSQL
    mapfile -t pg_files < <(ls -1t "$pg_dir"/clair_pg_*.dump 2>/dev/null || true)
    if (( ${#pg_files[@]} > keep_pg )); then
      for stale in "${pg_files[@]:$keep_pg}"; do
        rm -f "$stale"
      done
    fi
  else
    rm -f "$pg_tmp_file"
    echo "   [WARN] Échec pg_dump sur clair-db (non bloquant)." >&2
  fi
else
  echo "   [INFO] Conteneur clair-db arrêté : pg_dump ignoré."
fi

# 2. Snapshot JSON vérifié SHA-256 des tables utilisateur Finance (dans clair-api si actif)
api_container="$(docker ps --format '{{.Names}}' 2>/dev/null | grep -E '(^|[-_])clair-api([-_][0-9]+)?$' | head -n 1 || true)"
if [[ -n "$api_container" ]]; then
  if docker exec "$api_container" python -c '
from app.config import Settings
from app.finance_user_backup import backup_finance_user_tables_json
from app.finance_warehouse import warehouse_db_path
s = Settings()
res = backup_finance_user_tables_json(warehouse_db_path(s), backup_dir=s.resolved_finance_backup_dir, reason="ops_script")
print("OK" if res else "SKIPPED")
' 2>/dev/null | grep -q "OK"; then
    echo "   [OK] Tables utilisateur Finance sauvegardées (latest.json + history/)."
  else
    echo "   [INFO] Sauvegarde JSON Finance ignorée (entrepôt vide ou garde anti-vide)."
  fi

  if [[ "$with_warehouse" == true ]]; then
    echo "-> [backup] Snapshot SQLite à chaud de finance_warehouse.db (peut prendre quelques secondes)..."
    docker exec "$api_container" python -c '
from app.config import Settings
from app.finance_full_backup import create_warehouse_online_backup
from app.finance_warehouse import warehouse_db_path
s = Settings()
out = create_warehouse_online_backup(warehouse_db_path(s), s.resolved_finance_backup_dir)
print(f"OK {out[\"filename\"]} integrity={out[\"integrity_ok\"]}")
'
  fi
else
  echo "   [INFO] Conteneur clair-api arrêté : backup API ignoré."
fi

echo "-> [backup] Terminé."
