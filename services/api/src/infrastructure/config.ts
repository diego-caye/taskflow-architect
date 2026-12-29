import { readFileSync } from "node:fs";

type Env = Record<string, string | undefined>;

const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace"] as const;

/** Collects every problem before failing, so a broken deployment is fixed in one pass. */
class EnvReader {
  private readonly problems: string[] = [];

  constructor(private readonly env: Env) {}

  string(name: string, fallback?: string): string {
    const value = this.env[name] || fallback;
    if (value === undefined) this.problems.push(`${name} is required`);
    return value ?? "";
  }

  integer(name: string, fallback: number, { min, max }: { min: number; max: number }): number {
    const value = Number(this.env[name] || fallback);
    if (!Number.isInteger(value) || value < min || value > max) {
      this.problems.push(`${name} must be an integer between ${min} and ${max}`);
    }
    return value;
  }

  boolean(name: string, fallback: boolean): boolean {
    return this.oneOf(name, ["true", "false"], fallback ? "true" : "false") === "true";
  }

  oneOf<const T extends string>(name: string, allowed: readonly T[], fallback: T): T {
    const value = this.env[name] || fallback;
    const match = allowed.find((option) => option === value);
    if (match === undefined) this.problems.push(`${name} must be one of: ${allowed.join(", ")}`);
    return match ?? fallback;
  }

  url(name: string): string {
    const value = this.string(name);
    if (value && !URL.canParse(value)) this.problems.push(`${name} must be a valid URL`);
    return value;
  }

  /**
   * Reads NAME, or the file in NAME_FILE. Compose mounts secrets as files and ECS injects them as
   * variables.
   */
  secret(name: string, minLength = 1): string {
    let value = this.env[name] ?? "";
    const file = this.env[`${name}_FILE`];
    if (!value && file) {
      try {
        value = readFileSync(file, "utf8").trim();
      } catch {
        this.problems.push(`${name}_FILE cannot be read: ${file}`);
        return "";
      }
    }
    if (value.length < minLength) {
      this.problems.push(
        value
          ? `${name} must have at least ${minLength} characters`
          : `${name} or ${name}_FILE is required`,
      );
    }
    return value;
  }

  assertValid(): void {
    if (this.problems.length > 0) {
      throw new Error(`Invalid configuration:\n  - ${this.problems.join("\n  - ")}`);
    }
  }
}

const PORT_RANGE = { min: 1, max: 65_535 };

function readDatabase(env: EnvReader) {
  return {
    host: env.string("DB_HOST"),
    port: env.integer("DB_PORT", 5432, PORT_RANGE),
    database: env.string("DB_NAME"),
    user: env.string("DB_USER"),
    password: env.secret("DB_PASSWORD"),
    ssl: env.boolean("DB_SSL", false),
  };
}

export type DatabaseConfig = ReturnType<typeof readDatabase>;

export function loadDatabaseConfig(source: Env): DatabaseConfig {
  const env = new EnvReader(source);
  const config = readDatabase(env);
  env.assertValid();
  return config;
}

export function loadConfig(source: Env) {
  const env = new EnvReader(source);
  const config = {
    port: env.integer("PORT", 3000, PORT_RANGE),
    logLevel: env.oneOf("LOG_LEVEL", LOG_LEVELS, "info"),
    docsEnabled: env.boolean("API_DOCS_ENABLED", false),
    // How many proxies in front of the API to trust when working out the client address.
    trustedProxyHops: env.integer("TRUSTED_PROXY_HOPS", 0, { min: 0, max: 5 }),
    authRateLimitPerMinute: env.integer("AUTH_RATE_LIMIT_PER_MINUTE", 10, { min: 1, max: 10_000 }),
    database: readDatabase(env),
    rabbitmq: {
      host: env.string("RABBITMQ_HOST"),
      port: env.integer("RABBITMQ_PORT", 5672, PORT_RANGE),
      user: env.string("RABBITMQ_USER"),
      password: env.secret("RABBITMQ_PASSWORD"),
      tls: env.boolean("RABBITMQ_TLS", false),
    },
    jwt: {
      secret: env.secret("JWT_SECRET", 32),
      ttlSeconds: env.integer("JWT_TTL_SECONDS", 1800, { min: 60, max: 86_400 }),
    },
    worker: {
      url: env.url("WORKER_URL"),
      token: env.secret("WORKER_TOKEN", 32),
      timeoutMs: env.integer("WORKER_TIMEOUT_MS", 5000, { min: 100, max: 60_000 }),
    },
  };
  env.assertValid();
  return config;
}

export type Config = ReturnType<typeof loadConfig>;
