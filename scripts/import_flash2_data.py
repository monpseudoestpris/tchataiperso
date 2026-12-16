#!/usr/bin/env python3
"""Script CLI d'import à la demande des données `/home/chabert/Projets_Oscar/flash2/data` vers un compte monClair."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

BACKEND_DIR = Path(__file__).resolve().parents[1] / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.flashback.config_adapter import FlashbackSettingsAdapter
from app.flashback.external_flash2_importer import (
    DEFAULT_FLASH2_DATA_DIR,
    import_external_flash2_directory,
)
from app.models import Base, User


def main() -> int:
    parser = argparse.ArgumentParser(description="Importe les données flash2/data vers un compte utilisateur monClair.")
    parser.add_argument("--username", required=True, help="Nom d'utilisateur cible dans monClair")
    parser.add_argument(
        "--flash2-data-dir",
        default=str(DEFAULT_FLASH2_DATA_DIR),
        help="Chemin vers le dossier flash2/data",
    )
    parser.add_argument(
        "--source-db-url",
        default=None,
        help="URL SQLAlchemy optionnelle de la BDD flash2 si accessible",
    )
    parser.add_argument(
        "--enqueue-ocr",
        action="store_true",
        help="Planifier des tâches d'OCR pour les fichiers bruts importés",
    )
    args = parser.parse_args()

    settings = Settings()
    engine = create_engine(settings.db_url)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)
    fb_settings = FlashbackSettingsAdapter(settings)

    with sessions() as db:
        user = db.scalar(select(User).where(User.username == args.username))
        if user is None:
            print(f"Erreur : utilisateur monClair '{args.username}' introuvable.", file=sys.stderr)
            return 1
        summary = import_external_flash2_directory(
            db,
            target_user_id=user.id,
            settings=fb_settings,
            flash2_data_dir=Path(args.flash2_data_dir),
            source_db_url=args.source_db_url,
            enqueue_ocr_for_raw_files=args.enqueue_ocr,
        )
        db.commit()

    print(json.dumps(summary, ensure_ascii=False, indent=2))
    engine.dispose()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
