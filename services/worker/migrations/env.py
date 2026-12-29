import os

from alembic import context
from sqlalchemy import URL, create_engine

from app.config import DatabaseSettings, load_settings

settings = load_settings(DatabaseSettings, os.environ)
engine = create_engine(
    URL.create(
        "postgresql+psycopg",
        username=settings.db_user,
        password=settings.db_password.get_secret_value(),
        host=settings.db_host,
        port=settings.db_port,
        database=settings.db_name,
    )
)

with engine.connect() as connection:
    context.configure(connection=connection)
    with context.begin_transaction():
        context.run_migrations()
