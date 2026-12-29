from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any
from uuid import UUID

import psycopg
from psycopg.rows import TupleRow
from psycopg_pool import AsyncConnectionPool

from app.config import DatabaseSettings
from app.domain.events import TaskEvent
from app.domain.report import TaskMetrics

type Pool = AsyncConnectionPool[psycopg.AsyncConnection[TupleRow]]


class ProjectionUnavailableError(Exception):
    """The database does not respond. The operation was fine and can be repeated later."""


# The version check is what makes the consumer idempotent and tolerant to disorder: a repeated or
# late event does not match the WHERE clause. Deleted tasks stay as a tombstone for the same
# reason, since without the row a late event would create the task again.
_APPLY = """
INSERT INTO task_projection
    (task_id, user_id, status, version, created_at, completed_at, deleted)
VALUES
    (%(task_id)s, %(user_id)s, %(status)s, %(version)s, %(created_at)s, %(completed_at)s,
     %(deleted)s)
ON CONFLICT (task_id) DO UPDATE SET
    status = EXCLUDED.status,
    version = EXCLUDED.version,
    completed_at = EXCLUDED.completed_at,
    deleted = EXCLUDED.deleted
WHERE task_projection.version < EXCLUDED.version
"""

_METRICS = """
SELECT
    count(*) FILTER (WHERE status = 'pending'),
    count(*) FILTER (WHERE status = 'in_progress'),
    count(*) FILTER (WHERE status = 'completed'),
    (avg(extract(epoch FROM completed_at - created_at)))::float8
FROM task_projection
WHERE user_id = %s AND NOT deleted
"""


def create_pool(settings: DatabaseSettings) -> Pool:
    return AsyncConnectionPool(
        kwargs={
            "host": settings.db_host,
            "port": settings.db_port,
            "dbname": settings.db_name,
            "user": settings.db_user,
            "password": settings.db_password.get_secret_value(),
            "autocommit": True,
            "connect_timeout": 5,
            "options": "-c statement_timeout=10000",
        },
        min_size=1,
        max_size=10,
        timeout=5,
        # Discards connections that died with a database restart before handing them out.
        check=AsyncConnectionPool.check_connection,
        open=False,
    )


class TaskProjection:
    def __init__(self, pool: Pool) -> None:
        self._pool = pool

    async def apply(self, event: TaskEvent) -> bool:
        """Returns False when the event is a duplicate or older than what is already stored."""
        task = event.task
        async with self._execute(
            _APPLY,
            {
                "task_id": task.id,
                "user_id": task.user_id,
                "status": task.status,
                "version": task.version,
                "created_at": task.created_at,
                "completed_at": task.completed_at,
                "deleted": event.type == "task.deleted",
            },
        ) as cursor:
            return cursor.rowcount == 1

    async def metrics_for(self, user_id: UUID) -> TaskMetrics:
        async with self._execute(_METRICS, (user_id,)) as cursor:
            row = await cursor.fetchone()
        assert row is not None  # noqa: S101 - an aggregate without GROUP BY always returns a row
        return TaskMetrics(*row)

    async def is_available(self) -> bool:
        try:
            async with self._execute("SELECT 1", ()):
                return True
        except ProjectionUnavailableError:
            return False

    @asynccontextmanager
    async def _execute(
        self, query: str, params: dict[str, Any] | tuple[Any, ...]
    ) -> AsyncIterator[psycopg.AsyncCursor[TupleRow]]:
        try:
            async with self._pool.connection() as connection:
                yield await connection.execute(query, params)
        except psycopg.OperationalError as error:
            raise ProjectionUnavailableError(str(error)) from error
