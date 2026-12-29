import { normalizeEmail } from "../../domain/user.js";
import { InvalidCredentialsError } from "../errors.js";
import type { AccessToken, PasswordHasher, TokenService, UserRepository } from "../ports.js";
import type { Credentials } from "./register-user.js";

export class LoginUser {
  private decoyHash: Promise<string> | undefined;

  constructor(
    private readonly users: UserRepository,
    private readonly hasher: PasswordHasher,
    private readonly tokens: TokenService,
  ) {}

  async execute({ email, password }: Credentials): Promise<AccessToken> {
    const user = await this.users.findByEmail(normalizeEmail(email));

    // Verifying against a decoy makes unknown emails take as long as wrong passwords, so the
    // response time does not reveal which accounts exist.
    this.decoyHash ??= this.hasher.hash(crypto.randomUUID());
    const hash = user?.passwordHash ?? (await this.decoyHash);
    const matches = await this.hasher.verify(hash, password);

    if (!user || !matches) throw new InvalidCredentialsError();
    return this.tokens.issue(user.id);
  }
}
