import os
from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config

from app.config import DatabaseSettings, load_settings
from app.persistence.projection import Pool, TaskProjection, create_pool

_ALEMBIC_INI = Path(__file__).resolve().parents[2] / "alembic.ini"


@pytest.fixture(scope="session")
def _schema() -> None:
    command.upgrade(Config(_ALEMBIC_INI), "head")


@pytest.fixture
async def pool(_schema: None) -> AsyncIterator[Pool]:
    async with create_pool(load_settings(DatabaseSettings, os.environ)) as pool:
        async with pool.connection() as connection:
            await connection.execute("TRUNCATE task_projection")
        yield pool


@pytest.fixture
def projection(pool: Pool) -> TaskProjection:
    return TaskProjection(pool)
