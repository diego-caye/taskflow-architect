import os
from datetime import timedelta
from itertools import permutations
from uuid import uuid4

import pytest

from app.config import DatabaseSettings, load_settings
from app.domain.report import TaskMetrics
from app.persistence.projection import ProjectionUnavailableError, TaskProjection, create_pool
from tests.factories import task_event

USER, TASK = uuid4(), uuid4()
NOTHING = TaskMetrics(0, 0, 0, None)
HISTORY = [
    task_event(task_id=TASK, user_id=USER, version=1),
    task_event(task_id=TASK, user_id=USER, status="in_progress", version=2),
    task_event(task_id=TASK, user_id=USER, status="completed", version=3),
]
DELETION = task_event(task_id=TASK, user_id=USER, status="completed", version=4, deleted=True)


async def test_applies_each_event_once(projection: TaskProjection) -> None:
    assert await projection.apply(HISTORY[0]) is True
    assert await projection.apply(HISTORY[0]) is False
    assert await projection.metrics_for(USER) == TaskMetrics(1, 0, 0, None)


@pytest.mark.parametrize("order", list(permutations(range(3))), ids=str)
async def test_any_order_of_arrival_ends_in_the_latest_state(
    projection: TaskProjection, order: tuple[int, ...]
) -> None:
    for index in order:
        await projection.apply(HISTORY[index])
    assert await projection.metrics_for(USER) == TaskMetrics(0, 0, 1, 3600.0)


async def test_a_late_event_does_not_bring_back_a_deleted_task(projection: TaskProjection) -> None:
    assert await projection.apply(DELETION) is True
    for late in HISTORY:
        assert await projection.apply(late) is False
    assert await projection.metrics_for(USER) == NOTHING


async def test_metrics_only_count_the_current_tasks_of_the_user(projection: TaskProjection) -> None:
    for event in [
        task_event(user_id=USER),
        task_event(user_id=USER, status="in_progress", version=2),
        task_event(user_id=USER, status="completed", version=2, completed_after=timedelta(hours=1)),
        task_event(user_id=USER, status="completed", version=2, completed_after=timedelta(hours=2)),
        task_event(user_id=USER, status="completed", version=3, deleted=True),
        task_event(status="completed", version=2),
    ]:
        await projection.apply(event)

    assert await projection.metrics_for(USER) == TaskMetrics(
        pending=1, in_progress=1, completed=2, average_resolution_seconds=5400.0
    )
    assert await projection.metrics_for(uuid4()) == NOTHING


async def test_a_database_that_does_not_answer_is_reported_as_unavailable() -> None:
    # Nobody listens on this port. The consumer relies on this error to keep the event waiting.
    settings = load_settings(DatabaseSettings, os.environ | {"DB_PORT": "1"})
    pool = create_pool(settings)
    pool.timeout = 0.3
    await pool.open(wait=False)
    try:
        unreachable = TaskProjection(pool)
        with pytest.raises(ProjectionUnavailableError):
            await unreachable.apply(HISTORY[0])
        assert await unreachable.is_available() is False
    finally:
        await pool.close()
