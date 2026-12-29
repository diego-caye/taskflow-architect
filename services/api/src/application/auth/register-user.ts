import { normalizeEmail, type User } from "../../domain/user.js";
import type { Clock, PasswordHasher, UserRepository } from "../ports.js";

export interface Credentials {
  email: string;
  password: string;
}

export class RegisterUser {
  constructor(
    private readonly users: UserRepository,
    private readonly hasher: PasswordHasher,
    private readonly clock: Clock,
  ) {}

  async execute({ email, password }: Credentials): Promise<User> {
    const user: User = {
      id: crypto.randomUUID(),
      email: normalizeEmail(email),
      passwordHash: await this.hasher.hash(password),
      createdAt: this.clock.now(),
    };
    // No previous lookup: only the unique constraint is safe against two simultaneous sign-ups.
    await this.users.add(user);
    return user;
  }
}
