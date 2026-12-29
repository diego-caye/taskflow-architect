import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import type { AppDependencies } from "../app.js";
import { contextOf } from "../authentication.js";
import {
  ChangeStatusBody,
  CreateTaskBody,
  ListTasksQuery,
  problemResponses,
  TaskIdParams,
  TaskPageResponse,
  TaskResponse,
  toTaskResponse,
} from "../schemas.js";

const common = { tags: ["tasks"], security: [{ bearerAuth: [] }] };

export function taskRoutes(
  deps: Pick<
    AppDependencies,
    "createTask" | "getTask" | "listTasks" | "changeTaskStatus" | "deleteTask"
  >,
): FastifyPluginAsyncTypebox {
  return async (app) => {
    app.post(
      "/",
      {
        schema: {
          ...common,
          summary: "Create a task",
          body: CreateTaskBody,
          response: { 201: TaskResponse, ...problemResponses },
        },
      },
      async (request, reply) => {
        const task = await deps.createTask.execute(request.body, contextOf(request));
        return reply
          .code(201)
          .header("location", `/api/v1/tasks/${task.id}`)
          .send(toTaskResponse(task));
      },
    );

    app.get(
      "/",
      {
        schema: {
          ...common,
          summary: "List your tasks, newest first",
          querystring: ListTasksQuery,
          response: { 200: TaskPageResponse, ...problemResponses },
        },
      },
      async (request, reply) => {
        const { limit, offset } = request.query;
        const { items, total } = await deps.listTasks.execute(request.query, contextOf(request));
        return reply.code(200).send({ items: items.map(toTaskResponse), total, limit, offset });
      },
    );

    app.get(
      "/:id",
      {
        schema: {
          ...common,
          summary: "Get one of your tasks",
          params: TaskIdParams,
          response: { 200: TaskResponse, ...problemResponses },
        },
      },
      async (request, reply) => {
        const task = await deps.getTask.execute(request.params.id, contextOf(request));
        return reply.code(200).send(toTaskResponse(task));
      },
    );

    app.patch(
      "/:id/status",
      {
        schema: {
          ...common,
          summary: "Move a task to another status",
          params: TaskIdParams,
          body: ChangeStatusBody,
          response: { 200: TaskResponse, ...problemResponses },
        },
      },
      async (request, reply) => {
        const task = await deps.changeTaskStatus.execute(
          { id: request.params.id, status: request.body.status },
          contextOf(request),
        );
        return reply.code(200).send(toTaskResponse(task));
      },
    );

    app.delete(
      "/:id",
      {
        schema: {
          ...common,
          summary: "Delete a task",
          params: TaskIdParams,
          response: { 204: Type.Null({ description: "Deleted" }), ...problemResponses },
        },
      },
      async (request, reply) => {
        await deps.deleteTask.execute(request.params.id, contextOf(request));
        return reply.code(204).send(null);
      },
    );
  };
}
