from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from app.domain.events import TaskEvent

START = datetime(2026, 1, 10, 9, 0, tzinfo=UTC)
_TYPES = {
    "pending": "task.created",
    "in_progress": "task.status_changed",
    "completed": "task.completed",
}


def task_event(
    *,
    task_id: UUID | None = None,
    user_id: UUID | None = None,
    status: str = "pending",
    version: int = 1,
    deleted: bool = False,
    completed_after: timedelta = timedelta(hours=1),
) -> TaskEvent:
    completed = status == "completed"
    payload: dict[str, Any] = {
        "eventId": uuid4(),
        "type": "task.deleted" if deleted else _TYPES[status],
        "schemaVersion": 1,
        "correlationId": "req-1",
        "task": {
            "id": task_id or uuid4(),
            "userId": user_id or uuid4(),
            "status": status,
            "version": version,
            "createdAt": START,
            "completedAt": START + completed_after if completed else None,
        },
    }
    return TaskEvent.model_validate(payload)
