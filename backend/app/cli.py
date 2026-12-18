import argparse
from getpass import getpass
from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

from .auth import hash_password
from .config import Settings
from .models import Attachment, Conversation, Memory, User
from .schemas import LoginRequest


ROOT = Path(__file__).resolve().parent.parent
SCHEMA_REVISION = "0001_auth_owner_nullable"


def _alembic_config(settings: Settings) -> Config:
    config = Config(str(ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(ROOT / "migrations"))
    config.set_main_option("sqlalchemy.url", settings.db_url.replace("%", "%%"))
    return config


def _known_revisions(settings: Settings) -> set[str]:
    script = ScriptDirectory.from_config(_alembic_config(settings))
    return {rev.revision for rev in script.walk_revisions() if rev.revision}


def upgrade(settings: Settings, revision: str) -> None:
    command.upgrade(_alembic_config(settings), revision)


def prepare_schema(settings: Settings) -> None:
    engine = create_engine(settings.db_url, pool_pre_ping=True)
    try:
        with engine.connect() as connection:
            current = MigrationContext.configure(connection).get_current_revision()
    finally:
        engine.dispose()
    if current is None:
        upgrade(settings, SCHEMA_REVISION)
    elif current not in _known_revisions(settings):
        raise SystemExit(f"Révision de base non reconnue : {current}")


def create_admin(settings: Settings, username: str) -> None:
    username = LoginRequest(username=username, password="temporary-validation-password").username
    prepare_schema(settings)
    engine = create_engine(settings.db_url, pool_pre_ping=True)
    sessions = sessionmaker(engine, expire_on_commit=False)
    try:
        with sessions.begin() as db:
            if db.scalar(select(User.id).where(User.is_admin.is_(True))):
                print("Un administrateur existe déjà; aucun compte n'a été modifié.")
                return
        password = getpass("Mot de passe initial (12 caractères minimum) : ")
        confirmation = getpass("Confirmer le mot de passe : ")
        LoginRequest(username=username, password=password)
        if password != confirmation:
            raise SystemExit("Les mots de passe ne correspondent pas.")
        with sessions.begin() as db:
            db.add(User(username=username, password_hash=hash_password(password), is_admin=True))
    except IntegrityError as exc:
        raise SystemExit("Cet identifiant existe déjà.") from exc
    finally:
        engine.dispose()
    print(f"Administrateur {username} créé. Attribuez les données historiques avec migrate-legacy.")


def migrate_legacy(settings: Settings, username: str) -> None:
    username = LoginRequest(username=username, password="temporary-validation-password").username if username else ""
    prepare_schema(settings)
    engine = create_engine(settings.db_url, pool_pre_ping=True)
    sessions = sessionmaker(engine, expire_on_commit=False)
    try:
        with sessions.begin() as db:
            unowned_rows = sum(db.scalar(select(func.count()).select_from(model).where(model.user_id.is_(None)))
                               for model in (Conversation, Memory, Attachment))
            if not username and unowned_rows:
                raise SystemExit("Des données historiques existent; choisissez explicitement un admin avec --owner.")
            owner_query = select(User).where(User.is_admin.is_(True), User.active.is_(True))
            if username:
                owner_query = owner_query.where(User.username == username)
            owner = db.scalar(owner_query.order_by(User.created_at))
            if not owner:
                raise SystemExit("Le propriétaire doit être un administrateur actif existant.")
            for model in (Conversation, Memory, Attachment):
                db.execute(update(model).where(model.user_id.is_(None)).values(user_id=owner.id))
        upgrade(settings, "head")
    finally:
        engine.dispose()
    print(f"Données historiques attribuées à {username}; schéma finalisé.")


def restore_finance_backup(settings: Settings, file_arg: str, dry_run: bool) -> None:
    from .finance_user_backup import restore_finance_user_tables_json
    from .finance_warehouse import warehouse_db_path

    db_path = warehouse_db_path(settings)
    backup_file = Path(file_arg).expanduser().resolve() if file_arg else (settings.resolved_finance_backup_dir / "latest.json")
    engine = create_engine(settings.db_url, pool_pre_ping=True)
    sessions = sessionmaker(engine, expire_on_commit=False)
    try:
        result = restore_finance_user_tables_json(db_path, backup_file, dry_run=dry_run, sessions=sessions)
    finally:
        engine.dispose()
    mode_label = "[DRY-RUN] " if dry_run else ""
    print(f"{mode_label}Sauvegarde lue : {result['backup_file']} (exportée le {result['exported_at']})")
    for tbl, cnt in result["restored_counts"].items():
        print(f"  - {tbl}: {cnt} ligne(s)")
    for tbl, cnt in (result.get("pg_restored_counts") or {}).items():
        print(f"  - [PG] {tbl}: {cnt} ligne(s)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Administration de l'authentification et des données monClair")
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("migrate-schema", help="ajouter les tables d'authentification et les colonnes de propriétaire")
    create_parser = commands.add_parser("create-admin", help="créer le premier administrateur")
    create_parser.add_argument("--username", required=True)
    migrate_parser = commands.add_parser("migrate-legacy", help="attribuer explicitement les données existantes")
    migrate_parser.add_argument("--owner", default="", help="nom d'utilisateur admin propriétaire de l'historique")
    restore_fin = commands.add_parser(
        "restore-finance-backup",
        help="restaurer les portefeuilles et listes de suivi Finance depuis latest.json",
    )
    restore_fin.add_argument("--file", default="", help="chemin d'un fichier JSON de sauvegarde spécifique")
    restore_fin.add_argument("--dry-run", action="store_true", help="afficher les compteurs sans écrire en base")
    args = parser.parse_args()
    settings = Settings()

    if args.action == "migrate-schema":
        prepare_schema(settings)
        print("Schéma préparé. Créez le premier administrateur, puis attribuez les données historiques.")
    elif args.action == "create-admin":
        create_admin(settings, args.username)
    elif args.action == "restore-finance-backup":
        restore_finance_backup(settings, args.file, args.dry_run)
    else:
        migrate_legacy(settings, args.owner)


if __name__ == "__main__":
    main()
