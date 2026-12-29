import pytest

from app.consumer.handler import Outcome, TaskEventHandler
from app.domain.events import TaskEvent
from app.persistence.projection import ProjectionUnavailableError
from tests.factories import task_event


class StubProjection:
    def __init__(self, result: bool | Exception) -> None:
        self._result = result

    async def apply(self, event: TaskEvent) -> bool:
        if isinstance(self._result, Exception):
            raise self._result
        return self._result


@pytest.mark.parametrize(
    ("result", "outcome"),
    [
        (True, Outcome.DONE),
        (False, Outcome.DONE),
        (ProjectionUnavailableError("connection refused"), Outcome.DEPENDENCY_DOWN),
        (RuntimeError("a bug"), Outcome.FAILED),
    ],
    ids=["applied", "outdated", "database down", "unexpected error"],
)
async def test_decides_what_to_do_with_the_message(
    result: bool | Exception, outcome: Outcome
) -> None:
    body = task_event().model_dump_json(by_alias=True).encode()
    assert await TaskEventHandler(StubProjection(result)).handle(body) is outcome


@pytest.mark.parametrize("body", [b"not json", b"{}", b'{"type": "task.created"}'])
async def test_an_invalid_message_never_reaches_the_projection(body: bytes) -> None:
    handler = TaskEventHandler(StubProjection(AssertionError("must not be called")))
    assert await handler.handle(body) is Outcome.INVALID
