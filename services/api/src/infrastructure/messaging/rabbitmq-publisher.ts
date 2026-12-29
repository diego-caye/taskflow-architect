import { connect, type ChannelModel, type ConfirmChannel } from "amqplib";
import type { TaskEvent } from "../../application/task-event.js";
import type { Config } from "../config.js";
import type { Logger } from "../logger.js";
import type { EventPublisher } from "./outbox-relay.js";

export const EVENTS_EXCHANGE = "taskflow.events";
const CONNECT_TIMEOUT_MS = 5000;
const CONFIRM_TIMEOUT_MS = 5000;

interface Session {
  connection: ChannelModel;
  channel: ConfirmChannel;
  /** Ids of the messages the broker returned because no queue was bound. */
  returned: Set<string>;
}

/** Does not reconnect by itself: the outbox relay already retries with backoff. */
export class RabbitMqPublisher implements EventPublisher {
  private session: Session | undefined;

  constructor(
    private readonly config: Config["rabbitmq"],
    private readonly logger: Logger,
  ) {}

  get connected(): boolean {
    return this.session !== undefined;
  }

  async connect(): Promise<void> {
    if (this.session) return;

    const connection = await connect(
      {
        protocol: this.config.tls ? "amqps" : "amqp",
        hostname: this.config.host,
        port: this.config.port,
        username: this.config.user,
        password: this.config.password,
        heartbeat: 10,
      },
      { timeout: CONNECT_TIMEOUT_MS, servername: this.config.host },
    );
    connection.on("error", (error) => this.logger.warn({ err: error }, "broker connection error"));
    connection.on("close", () => {
      this.session = undefined;
    });

    // The broker can close a channel and leave its connection open. Every retry opens a new one, so
    // the old one has to be closed or they would pile up until the broker rejects everybody.
    try {
      const channel = await connection.createConfirmChannel();
      channel.on("error", (error) => this.logger.warn({ err: error }, "broker channel error"));
      channel.on("close", () => {
        this.session = undefined;
        void closeQuietly(connection);
      });
      const returned = new Set<string>();
      channel.on("return", (message) => returned.add(String(message.properties.messageId)));

      await channel.assertExchange(EVENTS_EXCHANGE, "topic", { durable: true });
      this.session = { connection, channel, returned };
    } catch (error) {
      await closeQuietly(connection);
      throw error;
    }
    this.logger.info("connected to the message broker");
  }

  async publish(events: readonly TaskEvent[]): Promise<void> {
    const session = this.session;
    if (!session) throw new Error("The message broker is not connected");

    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error("The message broker did not confirm in time"));
      }, CONFIRM_TIMEOUT_MS);
    });
    try {
      await Promise.race([
        Promise.all(events.map((event) => publishAndConfirm(session, event))),
        timeout,
      ]);
    } catch (error) {
      // The channel may still hold unconfirmed messages, so the retry starts from a clean one.
      await this.close();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async close(): Promise<void> {
    const session = this.session;
    this.session = undefined;
    if (session) await closeQuietly(session.connection);
  }
}

async function closeQuietly(connection: ChannelModel): Promise<void> {
  try {
    await connection.close();
  } catch {
    // It was already closed.
  }
}

function publishAndConfirm({ channel, returned }: Session, event: TaskEvent): Promise<void> {
  return new Promise((resolve, reject) => {
    channel.publish(
      EVENTS_EXCHANGE,
      event.type,
      Buffer.from(JSON.stringify(event)),
      {
        // Without a bound queue RabbitMQ would confirm the message and drop it.
        mandatory: true,
        persistent: true,
        contentType: "application/json",
        messageId: event.eventId,
        correlationId: event.correlationId,
        type: event.type,
      },
      (error: unknown) => {
        // The broker sends the return before the confirm of the same message.
        if (returned.delete(event.eventId)) reject(new Error("No queue is bound to the exchange"));
        else if (error) reject(new Error("The message broker rejected an event", { cause: error }));
        else resolve();
      },
    );
  });
}
