import asyncio
import logging
from contextlib import suppress
from dataclasses import dataclass

import aio_pika
from aio_pika.abc import (
    AbstractChannel,
    AbstractConnection,
    AbstractIncomingMessage,
    AbstractQueue,
)
from aio_pika.exceptions import CONNECTION_EXCEPTIONS

from app.config import Settings
from app.consumer.handler import Outcome, TaskEventHandler

logger = logging.getLogger(__name__)

_PREFETCH = 10
_DLQ_REPORT_INTERVAL_SECONDS = 60
_MAX_RECONNECT_DELAY_SECONDS = 15


@dataclass(frozen=True)
class Topology:
    exchange: str = "taskflow.events"
    queue: str = "reports.task-events"
    dead_letter_exchange: str = "reports.dlx"
    dead_letter_queue: str = "reports.task-events.dlq"
    delivery_limit: int = 5
    retry_min_ms: int = 2_000
    retry_max_ms: int = 30_000


async def connect(settings: Settings) -> AbstractConnection:
    return await aio_pika.connect(
        host=settings.rabbitmq_host,
        port=settings.rabbitmq_port,
        login=settings.rabbitmq_user,
        password=settings.rabbitmq_password.get_secret_value(),
        ssl=settings.rabbitmq_tls,
        timeout=5,
    )


async def declare_topology(channel: AbstractChannel, topology: Topology) -> AbstractQueue:
    dead_letters = await channel.declare_exchange(
        topology.dead_letter_exchange, aio_pika.ExchangeType.DIRECT, durable=True
    )
    dead_letter_queue = await channel.declare_queue(
        topology.dead_letter_queue, durable=True, arguments={"x-queue-type": "quorum"}
    )
    await dead_letter_queue.bind(dead_letters, topology.dead_letter_queue)

    events = await channel.declare_exchange(
        topology.exchange, aio_pika.ExchangeType.TOPIC, durable=True
    )
    queue = await channel.declare_queue(
        topology.queue,
        durable=True,
        arguments={
            "x-queue-type": "quorum",
            "x-dead-letter-exchange": topology.dead_letter_exchange,
            "x-dead-letter-routing-key": topology.dead_letter_queue,
            "x-delivery-limit": topology.delivery_limit,
            # The broker holds returned messages and makes each retry wait longer (RabbitMQ 4.3+).
            "x-delayed-retry-type": "all",
            "x-delayed-retry-min": topology.retry_min_ms,
            "x-delayed-retry-max": topology.retry_max_ms,
        },
    )
    await queue.bind(events, "task.*")
    return queue


async def settle(message: AbstractIncomingMessage, outcome: Outcome) -> None:
    match outcome:
        case Outcome.DONE:
            await message.ack()
        case Outcome.INVALID:
            await message.reject(requeue=False)
        # In a quorum queue, reject counts towards the delivery limit and nack does not.
        case Outcome.DEPENDENCY_DOWN:
            await message.nack(requeue=True)
        case Outcome.FAILED:
            await message.reject(requeue=True)


class TaskEventConsumer:
    def __init__(
        self, settings: Settings, handler: TaskEventHandler, topology: Topology | None = None
    ) -> None:
        self._settings = settings
        self._handler = handler
        self._topology = topology or Topology()
        self.connected = False

    async def run(self) -> None:
        """Consumes until cancelled. Declares the topology again on every reconnection."""
        delay = 1
        while True:
            try:
                await self._consume_until_disconnected()
                delay = 1
                logger.warning("disconnected from the message broker")
            except CONNECTION_EXCEPTIONS as error:
                logger.warning(
                    "message broker unavailable",
                    extra={"error": repr(error), "retryInSeconds": delay},
                )
            except Exception:
                # Nobody awaits this task until shutdown, so letting it end would go unnoticed.
                logger.exception("consumer failed", extra={"retryInSeconds": delay})
            await asyncio.sleep(delay)
            delay = min(delay * 2, _MAX_RECONNECT_DELAY_SECONDS)

    async def _consume_until_disconnected(self) -> None:
        # Closing the connection returns the unacknowledged messages to the queue. Applying them
        # again is harmless, so there is no need to wait for them on shutdown.
        async with await connect(self._settings) as connection:
            disconnected = asyncio.Event()
            connection.close_callbacks.add(lambda *_: disconnected.set())
            channel = await connection.channel()
            channel.close_callbacks.add(lambda *_: disconnected.set())
            await channel.set_qos(prefetch_count=_PREFETCH)

            queue = await declare_topology(channel, self._topology)
            await queue.consume(self._on_message)
            self.connected = True
            logger.info("consuming events", extra={"queue": queue.name})
            try:
                while not disconnected.is_set():
                    await self._report_dead_letters(channel)
                    with suppress(TimeoutError):
                        await asyncio.wait_for(disconnected.wait(), _DLQ_REPORT_INTERVAL_SECONDS)
            finally:
                self.connected = False

    async def _on_message(self, message: AbstractIncomingMessage) -> None:
        outcome = await self._handler.handle(message.body)
        try:
            await settle(message, outcome)
        except CONNECTION_EXCEPTIONS as error:
            logger.warning(
                "message not settled, the broker will redeliver it",
                extra={"messageId": message.message_id, "error": repr(error)},
            )

    async def _report_dead_letters(self, channel: AbstractChannel) -> None:
        # Amazon MQ has no per-queue metrics for RabbitMQ 4, so the alarm is fed from this log.
        queue = await channel.declare_queue(self._topology.dead_letter_queue, passive=True)
        depth = queue.declaration_result.message_count or 0
        logger.log(
            logging.ERROR if depth else logging.INFO, "dead letter queue", extra={"dlqDepth": depth}
        )
