import { EventEmitter } from "node:events";
import { connect } from "amqplib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RabbitMqPublisher } from "../../src/infrastructure/messaging/rabbitmq-publisher.js";
import { silentLogger } from "../support/postgres.js";

vi.mock("amqplib", () => ({ connect: vi.fn() }));

// A real broker does not tell a test how many connections it holds, so these cases use a fake one.
class FakeConnection extends EventEmitter {
  closed = false;
  readonly channel = Object.assign(new EventEmitter(), {
    assertExchange: () => Promise.resolve(),
  });

  createConfirmChannel() {
    return Promise.resolve(this.channel);
  }

  close(): Promise<void> {
    if (this.closed) throw new Error("already closed");
    this.closed = true;
    return Promise.resolve();
  }
}

let opened: FakeConnection[];
let publisher: RabbitMqPublisher;

beforeEach(() => {
  opened = [];
  vi.mocked(connect).mockImplementation((() => {
    const connection = new FakeConnection();
    opened.push(connection);
    return Promise.resolve(connection);
  }) as never);
  publisher = new RabbitMqPublisher(
    { host: "broker", port: 5672, user: "user", password: "password", tls: false },
    silentLogger,
  );
});

describe("RabbitMqPublisher connections", () => {
  it("does not leave one open when the setup fails", async () => {
    vi.mocked(connect).mockImplementationOnce((() => {
      const connection = new FakeConnection();
      connection.channel.assertExchange = () => Promise.reject(new Error("ACCESS_REFUSED"));
      opened.push(connection);
      return Promise.resolve(connection);
    }) as never);

    await expect(publisher.connect()).rejects.toThrow("ACCESS_REFUSED");
    expect(opened.map(({ closed }) => closed)).toEqual([true]);
    expect(publisher.connected).toBe(false);
  });

  it("does not leave one open when the broker closes only the channel", async () => {
    await publisher.connect();
    opened[0]?.channel.emit("close");
    expect(publisher.connected).toBe(false);

    await publisher.connect();
    expect(opened.map(({ closed }) => closed)).toEqual([true, false]);
    expect(publisher.connected).toBe(true);
  });
});
