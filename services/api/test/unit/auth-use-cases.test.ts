import { beforeEach, describe, expect, it } from "vitest";
import { LoginUser } from "../../src/application/auth/login-user.js";
import { RegisterUser } from "../../src/application/auth/register-user.js";
import {
  EmailAlreadyRegisteredError,
  InvalidCredentialsError,
} from "../../src/application/errors.js";
import {
  FakePasswordHasher,
  FakeTokenService,
  InMemoryUserRepository,
  ManualClock,
} from "../support/fakes.js";

let hasher: FakePasswordHasher;
let register: RegisterUser;
let login: LoginUser;

beforeEach(() => {
  const users = new InMemoryUserRepository();
  hasher = new FakePasswordHasher();
  register = new RegisterUser(users, hasher, new ManualClock());
  login = new LoginUser(users, hasher, new FakeTokenService());
});

describe("RegisterUser", () => {
  it("stores the hash, never the password", async () => {
    const user = await register.execute({ email: "ana@example.com", password: "correct horse" });
    expect(user.passwordHash).toBe("hashed:correct horse");
  });

  it("treats emails that differ only in casing as the same account", async () => {
    await register.execute({ email: "ana@example.com", password: "correct horse" });
    await expect(
      register.execute({ email: " Ana@Example.com ", password: "another one" }),
    ).rejects.toThrow(EmailAlreadyRegisteredError);
  });
});

describe("LoginUser", () => {
  it("issues a token for the right user", async () => {
    const user = await register.execute({ email: "ana@example.com", password: "correct horse" });
    const token = await login.execute({ email: "ANA@example.com", password: "correct horse" });
    expect(token.accessToken).toBe(`token-for:${user.id}`);
  });

  it("answers the same way, and does the same work, for a wrong password and an unknown email", async () => {
    await register.execute({ email: "ana@example.com", password: "correct horse" });

    await expect(login.execute({ email: "ana@example.com", password: "nope" })).rejects.toThrow(
      InvalidCredentialsError,
    );
    await expect(login.execute({ email: "nobody@example.com", password: "nope" })).rejects.toThrow(
      InvalidCredentialsError,
    );
    expect(hasher.verifications).toBe(2);
  });
});
