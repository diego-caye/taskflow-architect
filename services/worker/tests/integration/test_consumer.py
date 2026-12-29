"""The failure handling relies on RabbitMQ features, so it is tested against a real broker."""

import asyncio
import os
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import suppress
from dataclasses import dataclass, field
from uuid import uuid4

import pytest
from aio_pika import Message
from aio_pika.abc import AbstractChannel
from aio_pika.exceptions import PublishError

from app.config import Settings, load_settings
from app.consumer.handler import TaskEventHandler
from app.consumer.rabbitmq import TaskEventConsumer, Topology, connect, declare_topology
from app.domain.events import TaskEvent
from app.persistence.projection import ProjectionUnavailableError
from app.redrive import redrive
from tests.factories import task_event

DELIVERY_LIMIT = 2


@dataclass
class FlakyProjection:
    """Raises `failure` the first `failures` times and works from then on."""

    failure: Exception = field(default_factory=RuntimeError)
    failures: int = 0
    attempts: int = 0
    applied: list[TaskEvent] = field(default_factory=list)

    async def apply(self, event: TaskEvent) -> bool:
        self.attempts += 1
        if self.attempts <= self.failures:
            raise self.failure
        self.applied.append(event)
        return True


@pytest.fixture
def settings() -> Settings:
    return load_settings(Settings, os.environ)


@pytest.fixture
def topology() -> Topology:
    # Own names per test, and short waits: the real ones take half a minute to run out.
    name = f"test-{uuid4()}"
    return Topology(
        exchange=f"{name}.events",
        queue=name,
        dead_letter_exchange=f"{name}.dlx",
        dead_letter_queue=f"{name}.dlq",
        delivery_limit=DELIVERY_LIMIT,
        retry_min_ms=50,
        retry_max_ms=100,
    )


@pytest.fixture
async def channel(settings: Settings, topology: Topology) -> AsyncIterator[AbstractChannel]:
    async with await connect(settings) as connection:
        channel = await connection.channel()
        yield channel
        for queue in (topology.queue, topology.dead_letter_queue):
            await channel.queue_delete(queue)
        for exchange in (topology.exchange, topology.dead_letter_exchange):
            await channel.exchange_delete(exchange)


type StartConsumer = Callable[[FlakyProjection], Awaitable[None]]


@pytest.fixture
async def start_consumer(
    settings: Settings, topology: Topology, channel: AbstractChannel
) -> AsyncIterator[StartConsumer]:
    running: list[asyncio.Task[None]] = []

    async def start(projection: FlakyProjection) -> None:
        consumer = TaskEventConsumer(settings, TaskEventHandler(projection), topology)
        running.append(asyncio.create_task(consumer.run()))
        await eventually(lambda: consumer.connected)

    yield start
    for task in running:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


async def eventually(condition: Callable[[], bool]) -> None:
    async with asyncio.timeout(10):
        while not condition():
            await asyncio.sleep(0.02)


async def publish(channel: AbstractChannel, topology: Topology, body: bytes) -> None:
    exchange = await channel.get_exchange(topology.exchange)
    await exchange.publish(Message(body), routing_key="task.created")


async def dead_letter(channel: AbstractChannel, topology: Topology) -> bytes | None:
    queue = await channel.get_queue(topology.dead_letter_queue)
    message = await queue.get(fail=False, no_ack=True)
    return message.body if message else None


async def wait_for_dead_letter(channel: AbstractChannel, topology: Topology) -> bytes:
    async with asyncio.timeout(10):
        while (body := await dead_letter(channel, topology)) is None:
            await asyncio.sleep(0.05)
    return body


EVENT = task_event()
BODY = EVENT.model_dump_json(by_alias=True).encode()


async def test_an_invalid_message_goes_to_the_dead_letter_queue_and_the_next_one_is_applied(
    start_consumer: StartConsumer, channel: AbstractChannel, topology: Topology
) -> None:
    projection = FlakyProjection()
    await start_consumer(projection)
    await publish(channel, topology, b"not an event")
    await publish(channel, topology, BODY)

    assert await wait_for_dead_letter(channel, topology) == b"not an event"
    await eventually(lambda: projection.applied == [EVENT])


async def test_a_database_outage_never_sends_events_to_the_dead_letter_queue(
    start_consumer: StartConsumer, channel: AbstractChannel, topology: Topology
) -> None:
    outage = DELIVERY_LIMIT * 4
    projection = FlakyProjection(failure=ProjectionUnavailableError(), failures=outage)
    await start_consumer(projection)
    await publish(channel, topology, BODY)

    await eventually(lambda: projection.applied == [EVENT])
    assert projection.attempts == outage + 1
    assert await dead_letter(channel, topology) is None


async def test_an_unexpected_error_is_retried_a_limited_number_of_times(
    start_consumer: StartConsumer, channel: AbstractChannel, topology: Topology
) -> None:
    projection = FlakyProjection(failures=1000)
    await start_consumer(projection)
    await publish(channel, topology, BODY)

    assert await wait_for_dead_letter(channel, topology) == BODY
    assert projection.attempts == DELIVERY_LIMIT + 1


async def test_redrive_keeps_the_dead_letter_when_the_main_queue_does_not_exist(
    channel: AbstractChannel, topology: Topology, settings: Settings
) -> None:
    await declare_topology(channel, topology)
    await channel.queue_delete(topology.queue)
    await channel.default_exchange.publish(Message(BODY), routing_key=topology.dead_letter_queue)

    with pytest.raises(PublishError):
        await redrive(settings, topology)
    assert await wait_for_dead_letter(channel, topology) == BODY


async def test_redrive_gives_dead_letters_another_chance(
    start_consumer: StartConsumer,
    channel: AbstractChannel,
    topology: Topology,
    settings: Settings,
) -> None:
    projection = FlakyProjection(failures=DELIVERY_LIMIT + 1)
    await start_consumer(projection)
    await publish(channel, topology, BODY)
    await eventually(lambda: projection.attempts == DELIVERY_LIMIT + 1)

    async with asyncio.timeout(10):
        while await redrive(settings, topology) == 0:
            await asyncio.sleep(0.05)

    await eventually(lambda: projection.applied == [EVENT])
    assert await dead_letter(channel, topology) is None
