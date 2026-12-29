import type { FastifyRequest, onRequestAsyncHookHandler } from "fastify";
import { UnauthorizedError } from "../application/errors.js";
import type { TokenService } from "../application/ports.js";
import type { RequestContext } from "../application/request-context.js";

declare module "fastify" {
  interface FastifyRequest {
    userId: string;
  }
}

export function authenticateWith(tokens: TokenService): onRequestAsyncHookHandler {
  return async (request) => {
    const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? "")?.[1];
    if (!token) throw new UnauthorizedError();
    request.userId = (await tokens.verify(token)).userId;
  };
}

export function contextOf(request: FastifyRequest): RequestContext {
  return { userId: request.userId, correlationId: request.id };
}
