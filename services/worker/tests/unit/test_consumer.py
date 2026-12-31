import asyncio
from unittest.mock import Mock

import pytest

from app.config import Settings
from app.consumer.rabbitmq import TaskEventConsumer


async def test_an_unexpected_error_is_logged_and_retried_with_backoff(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    delays: list[float] = []
    reconnecting = asyncio.Event()

    async def connect(_: Settings) -> None:
        if len(delays) < 2:
            # Not a RuntimeError, which aio-pika counts as a connection error.
            raise ValueError("a bug")
        reconnecting.set()
        await asyncio.Event().wait()

    async def sleep(delay: float) -> None:
        delays.append(delay)

    monkeypatch.setattr("app.consumer.rabbitmq.connect", connect)
    monkeypatch.setattr(asyncio, "sleep", sleep)
    consuming = asyncio.create_task(TaskEventConsumer(Mock(), Mock()).run())
    async with asyncio.timeout(5):
        await reconnecting.wait()

    assert delays == [1, 2]
    errors = [record.exc_info[1] for record in caplog.records if record.exc_info]
    assert [repr(error) for error in errors] == ["ValueError('a bug')"] * 2

    consuming.cancel()
    with pytest.raises(asyncio.CancelledError):
        await consuming
