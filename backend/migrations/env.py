from logging.config import fileConfig
from pathlib import Path

from alembic import context
from sqlalchemy import engine_from_config, pool

from app.config import Settings
from app.models import Base
from app import language_models  # noqa: F401  (tables Langues — ADR-0014)
from app import code_models  # noqa: F401  (tables Studio Code — ADR-0015)
from app import arena_models  # noqa: F401  (tables Arène de Réflexion)
from app.flashback import models as flashback_models  # noqa: F401  (tables Flashback — ADR-0018)
from app.flashback import models_learning as flashback_models_learning  # noqa: F401

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)
root_env = Path(__file__).resolve().parents[2] / ".env"
config.set_main_option("sqlalchemy.url", Settings(_env_file=root_env).db_url.replace("%", "%%"))
target_metadata = Base.metadata


def run_migrations_offline():
    context.configure(url=config.get_main_option("sqlalchemy.url"), target_metadata=target_metadata,
                      literal_binds=True, dialect_opts={"paramstyle": "named"}, compare_type=True)
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online():
    connectable = engine_from_config(config.get_section(config.config_ini_section), prefix="sqlalchemy.",
                                     poolclass=pool.NullPool)
    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata,
                          render_as_batch=connection.dialect.name == "sqlite", compare_type=True)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
