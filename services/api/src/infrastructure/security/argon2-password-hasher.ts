import argon2 from "argon2";
import type { PasswordHasher } from "../../application/ports.js";

// OWASP baseline for argon2id. The parameters travel inside each hash, so raising them later does
// not invalidate the existing ones.
const OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export class Argon2PasswordHasher implements PasswordHasher {
  hash(password: string): Promise<string> {
    return argon2.hash(password, OPTIONS);
  }

  verify(hash: string, password: string): Promise<boolean> {
    return argon2.verify(hash, password);
  }
}
