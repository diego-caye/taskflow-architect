import { jwtVerify, SignJWT } from "jose";
import { UnauthorizedError } from "../../application/errors.js";
import type { AccessToken, TokenService } from "../../application/ports.js";
import type { Config } from "../config.js";

// Symmetric on purpose: the API is the only service that issues and verifies these tokens.
const ALGORITHM = "HS256";
const ISSUER = "taskflow-api";
const AUDIENCE = "taskflow-web";

export class JwtTokenService implements TokenService {
  private readonly key: Uint8Array;
  private readonly ttlSeconds: number;

  constructor({ secret, ttlSeconds }: Config["jwt"]) {
    this.key = new TextEncoder().encode(secret);
    this.ttlSeconds = ttlSeconds;
  }

  async issue(userId: string): Promise<AccessToken> {
    const accessToken = await new SignJWT()
      .setProtectedHeader({ alg: ALGORITHM })
      .setSubject(userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.ttlSeconds}s`)
      .sign(this.key);
    return { accessToken, expiresInSeconds: this.ttlSeconds };
  }

  async verify(token: string): Promise<{ userId: string }> {
    try {
      const { payload } = await jwtVerify<{ sub: string }>(token, this.key, {
        // Never trust the algorithm announced by the token itself.
        algorithms: [ALGORITHM],
        issuer: ISSUER,
        audience: AUDIENCE,
        requiredClaims: ["sub", "exp"],
      });
      return { userId: payload.sub };
    } catch {
      throw new UnauthorizedError();
    }
  }
}
