import { connect, type ChannelModel } from "amqplib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTaskEvent } from "../../src/application/task-event.js";
import { Task } from "../../src/domain/task.js";
import {
  EVENTS_EXCHANGE,
  RabbitMqPublisher,
} from "../../src/infrastructure/messaging/rabbitmq-publisher.js";
import { silentLogger } from "../support/postgres.js";

// Built-in account of the disposable broker in docker-compose.test.yml.
const broker = {
  host: process.env["RABBITMQ_HOST"] ?? "localhost",
  port: 5672,
  user: "guest",
  password: "guest",
  tls: false,
};

const task = Task.create({
  id: crypto.randomUUID(),
  userId: crypto.randomUUID(),
  title: "Published",
  now: new Date(),
});
const event = createTaskEvent("task.created", task, {
  userId: task.userId,
  correlationId: "req-1",
});

let connection: ChannelModel;
const publisher = new RabbitMqPublisher(broker, silentLogger);

beforeAll(async () => {
  connection = await connect({
    hostname: broker.host,
    username: broker.user,
    password: broker.password,
  });
});
afterAll(async () => {
  await publisher.close();
  await connection.close();
});

describe("RabbitMqPublisher", () => {
  it("fails when no queue is bound, instead of letting the broker drop the event", async () => {
    await publisher.connect();
    await expect(publisher.publish([event])).rejects.toThrow("No queue is bound");
  });

  it("delivers a persistent message that identifies the event", async () => {
    const channel = await connection.createChannel();
    const { queue } = await channel.assertQueue("", { exclusive: true });
    await channel.bindQueue(queue, EVENTS_EXCHANGE, "task.*");

    await publisher.connect();
    await publisher.publish([event]);

    const message = await channel.get(queue, { noAck: true });
    if (!message) throw new Error("The message did not arrive");
    expect(JSON.parse(message.content.toString())).toEqual(event);
    expect(message.fields.routingKey).toBe("task.created");
    expect(message.properties).toMatchObject({
      messageId: event.eventId,
      correlationId: "req-1",
      contentType: "application/json",
      deliveryMode: 2,
    });
  });
});
