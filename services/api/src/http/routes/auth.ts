import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { AppDependencies, AppOptions } from "../app.js";
import {
  LoginBody,
  problemResponses,
  RegisterBody,
  TokenResponse,
  UserResponse,
} from "../schemas.js";

export function authRoutes(
  { registerUser, loginUser }: Pick<AppDependencies, "registerUser" | "loginUser">,
  { authRateLimitPerMinute }: Pick<AppOptions, "authRateLimitPerMinute">,
): FastifyPluginAsyncTypebox {
  // Per client address: slows down password guessing and mass sign-ups.
  const config = { rateLimit: { max: authRateLimitPerMinute, timeWindow: "1 minute" } };

  return async (app) => {
    app.post(
      "/register",
      {
        config,
        schema: {
          tags: ["auth"],
          summary: "Create an account",
          body: RegisterBody,
          response: { 201: UserResponse, ...problemResponses },
        },
      },
      async (request, reply) => {
        const user = await registerUser.execute(request.body);
        return reply
          .code(201)
          .send({ id: user.id, email: user.email, createdAt: user.createdAt.toISOString() });
      },
    );

    app.post(
      "/login",
      {
        config,
        schema: {
          tags: ["auth"],
          summary: "Get an access token",
          body: LoginBody,
          response: { 200: TokenResponse, ...problemResponses },
        },
      },
      async (request, reply) => {
        const { accessToken, expiresInSeconds } = await loginUser.execute(request.body);
        return reply
          .code(200)
          .send({ accessToken, tokenType: "Bearer", expiresIn: expiresInSeconds });
      },
    );
  };
}
