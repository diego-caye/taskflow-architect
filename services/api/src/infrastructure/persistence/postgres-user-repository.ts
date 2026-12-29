import pg from "pg";
import { EmailAlreadyRegisteredError } from "../../application/errors.js";
import type { UserRepository } from "../../application/ports.js";
import type { User } from "../../domain/user.js";
import { UNIQUE_VIOLATION } from "./database.js";

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  created_at: Date;
}

export class PostgresUserRepository implements UserRepository {
  constructor(private readonly pool: pg.Pool) {}

  async findByEmail(email: string): Promise<User | null> {
    const { rows } = await this.pool.query<UserRow>(
      "SELECT id, email, password_hash, created_at FROM users WHERE email = $1",
      [email],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      passwordHash: row.password_hash,
      createdAt: row.created_at,
    };
  }

  async add(user: User): Promise<void> {
    try {
      await this.pool.query(
        "INSERT INTO users (id, email, password_hash, created_at) VALUES ($1, $2, $3, $4)",
        [user.id, user.email, user.passwordHash, user.createdAt],
      );
    } catch (error) {
      if (error instanceof pg.DatabaseError && error.code === UNIQUE_VIOLATION) {
        throw new EmailAlreadyRegisteredError();
      }
      throw error;
    }
  }
}
