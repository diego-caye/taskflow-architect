"""Returns the dead letters to the main queue, once their cause is fixed.

Usage: python -m app.redrive
"""

import asyncio
import os

from aio_pika import Message

from app.config import Settings, load_settings
from app.consumer.rabbitmq import Topology, connect


async def redrive(settings: Settings, topology: Topology) -> int:
    async with await connect(settings) as connection:
        # Without on_return_raises, publishing to a queue that does not exist would look like a
        # success and the message would be lost.
        channel = await connection.channel(publisher_confirms=True, on_return_raises=True)
        dead_letters = await channel.declare_queue(topology.dead_letter_queue, passive=True)
        # Only the ones there are now: a message that fails again must not loop forever.
        pending = dead_letters.declaration_result.message_count or 0
        moved = 0
        for _ in range(pending):
            dead = await dead_letters.get(fail=False)
            if dead is None:
                break
            # Straight to this queue. Through the exchange, every other consumer would get it too.
            await channel.default_exchange.publish(
                Message(
                    dead.body,
                    content_type=dead.content_type,
                    message_id=dead.message_id,
                    correlation_id=dead.correlation_id,
                    type=dead.type,
                    delivery_mode=dead.delivery_mode,
                ),
                routing_key=topology.queue,
            )
            # Acknowledged after the confirm: a crash in between duplicates it, but never loses it.
            await dead.ack()
            moved += 1
        return moved


if __name__ == "__main__":
    count = asyncio.run(redrive(load_settings(Settings, os.environ), Topology()))
    print(f"{count} messages returned to the queue")
