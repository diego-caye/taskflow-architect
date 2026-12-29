from datetime import datetime
from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator
from pydantic.alias_generators import to_camel

type TaskStatus = Literal["pending", "in_progress", "completed"]


class _ContractModel(BaseModel):
    # Unknown fields are ignored so that the producer can add fields without breaking this service.
    model_config = ConfigDict(alias_generator=to_camel, extra="ignore", frozen=True)


class TaskSnapshot(_ContractModel):
    id: UUID
    user_id: UUID
    status: TaskStatus
    version: int = Field(ge=1)
    created_at: datetime
    completed_at: datetime | None

    @model_validator(mode="after")
    def completion_date_matches_status(self) -> Self:
        if (self.status == "completed") != (self.completed_at is not None):
            raise ValueError("completedAt must be present only in completed tasks")
        return self


class TaskEvent(_ContractModel):
    """Consumer side of contracts/events/task-event.v1.schema.json: only what this service uses."""

    event_id: UUID
    type: Literal["task.created", "task.status_changed", "task.completed", "task.deleted"]
    schema_version: Literal[1]
    correlation_id: str
    task: TaskSnapshot
