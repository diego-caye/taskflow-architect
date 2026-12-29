import logging
from enum import Enum, auto
from typing import Protocol

from pydantic import ValidationError

from app.domain.events import TaskEvent
from app.persistence.projection import ProjectionUnavailableError

logger = logging.getLogger(__name__)


class Outcome(Enum):
    """What to do with a message, regardless of the broker that delivered it."""

    DONE = auto()
    INVALID = auto()
    """It will never be valid: retrying is useless."""
    DEPENDENCY_DOWN = auto()
    """The message is fine. It waits for as long as the outage lasts."""
    FAILED = auto()
    """Unknown cause. It gets a limited number of attempts."""


class Projection(Protocol):
    async def apply(self, event: TaskEvent) -> bool: ...


class TaskEventHandler:
    def __init__(self, projection: Projection) -> None:
        self._projection = projection

    async def handle(self, body: bytes) -> Outcome:
        try:
            event = TaskEvent.model_validate_json(body)
        except ValidationError as error:
            problems = error.errors(include_input=False, include_url=False, include_context=False)
            logger.error("invalid event", extra={"problems": problems})
            return Outcome.INVALID

        context = {
            "eventId": event.event_id,
            "eventType": event.type,
            "taskId": event.task.id,
            "taskVersion": event.task.version,
            "correlationId": event.correlation_id,
        }
        try:
            applied = await self._projection.apply(event)
        except ProjectionUnavailableError as error:
            logger.warning(
                "database unavailable, event postponed", extra=context | {"error": error}
            )
            return Outcome.DEPENDENCY_DOWN
        except Exception:
            logger.exception("event failed", extra=context)
            return Outcome.FAILED

        logger.info("event applied" if applied else "outdated event ignored", extra=context)
        return Outcome.DONE
