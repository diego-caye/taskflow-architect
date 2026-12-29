import { SignJWT, UnsecuredJWT } from "jose";
import { describe, expect, it } from "vitest";
import { buildTestApp, jwtSecret, problemOf } from "../support/test-app.js";

const credentials = { email: "ana@example.com", password: "correct horse" };

describe("POST /auth/register", () => {
  it("creates the account without exposing the password hash", async () => {
    const { app } = await buildTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: credentials,
    });

    expect(response.statusCode).toBe(201);
    expect(Object.keys(response.json<object>()).sort()).toEqual(["createdAt", "email", "id"]);
  });

  it("answers 409 when the email is taken", async () => {
    const { app, signIn } = await buildTestApp();
    await signIn(credentials.email);
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: credentials,
    });

    expect(problemOf(response)).toMatchObject({
      type: "urn:taskflow:problem:email-already-registered",
      status: 409,
    });
  });

  it("names the invalid fields", async () => {
    const { app } = await buildTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { email: "not-an-email", password: "correct horse" },
    });

    expect(problemOf(response)).toMatchObject({ status: 400, errors: [{ field: "email" }] });
  });
});

describe("POST /auth/login", () => {
  it("rejects a login email that the database could not even search", async () => {
    const { app } = await buildTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "a\u0000@example.com", password: "whatever" },
    });
    expect(problemOf(response)).toMatchObject({ status: 400, errors: [{ field: "email" }] });
  });

  it("does not reveal whether the email exists", async () => {
    const { app, signIn } = await buildTestApp();
    await signIn(credentials.email);
    const login = async (email: string) => {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { email, password: "wrong password" },
      });
      return { ...problemOf(response), correlationId: "" };
    };

    const wrongPassword = await login(credentials.email);
    expect(wrongPassword.status).toBe(401);
    expect(await login("nobody@example.com")).toEqual(wrongPassword);
  });

  it("limits the attempts per client, even if the client forges X-Forwarded-For", async () => {
    const { app } = await buildTestApp({ authRateLimitPerMinute: 2, trustedProxyHops: 1 });
    const attempt = async (forwardedFor: string) => {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { "x-forwarded-for": forwardedFor },
        payload: credentials,
      });
      return response.statusCode;
    };

    // The proxy appends the real address (last); whatever precedes it was sent by the client.
    expect(await attempt("1.1.1.1, 203.0.113.7")).toBe(401);
    expect(await attempt("2.2.2.2, 203.0.113.7")).toBe(401);
    expect(await attempt("3.3.3.3, 203.0.113.7")).toBe(429);
    expect(await attempt("203.0.113.8")).toBe(401);
  });
});

describe("access tokens", () => {
  const sign = (alg: string, secret: string, expiresAt = "30m") =>
    new SignJWT()
      .setProtectedHeader({ alg })
      .setSubject("user-1")
      .setIssuer("taskflow-api")
      .setAudience("taskflow-web")
      .setExpirationTime(expiresAt)
      .sign(new TextEncoder().encode(secret));

  const listTasksWith = async (authorization?: string) => {
    const { app } = await buildTestApp();
    return app.inject({
      url: "/api/v1/tasks",
      headers: authorization === undefined ? {} : { authorization },
    });
  };

  it("accepts a valid token", async () => {
    const response = await listTasksWith(`Bearer ${await sign("HS256", jwtSecret)}`);
    expect(response.statusCode).toBe(200);
  });

  it.each<[string, () => Promise<string | undefined> | string | undefined]>([
    ["is missing", () => undefined],
    ["is not a JWT", () => "Bearer nonsense"],
    ["has expired", async () => `Bearer ${await sign("HS256", jwtSecret, "-1m")}`],
    ["was signed with another key", async () => `Bearer ${await sign("HS256", "x".repeat(64))}`],
    ["uses another algorithm", async () => `Bearer ${await sign("HS512", jwtSecret)}`],
    [
      "is not signed (alg none)",
      () => {
        const token = new UnsecuredJWT()
          .setSubject("user-1")
          .setIssuer("taskflow-api")
          .setAudience("taskflow-web")
          .setExpirationTime("30m")
          .encode();
        return `Bearer ${token}`;
      },
    ],
  ])("answers 401 when the token %s", async (_case, authorization) => {
    const response = await listTasksWith(await authorization());

    expect(problemOf(response).type).toBe("urn:taskflow:problem:unauthorized");
    expect(response.statusCode).toBe(401);
    expect(response.headers["www-authenticate"]).toBe("Bearer");
  });
});
