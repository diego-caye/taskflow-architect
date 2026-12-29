import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const contractsDir =
  process.env["CONTRACTS_DIR"] ?? resolve(import.meta.dirname, "../../../../contracts");

const ajv = new Ajv2020({ strict: true, allErrors: true });
addFormats.default(ajv);

const validate = ajv.compile(
  JSON.parse(
    readFileSync(join(contractsDir, "events/task-event.v1.schema.json"), "utf8"),
  ) as object,
);

/** Returns the violations of the published event contract; empty when the event complies. */
export function contractViolations(event: unknown): string[] {
  // Through JSON, because that is what consumers receive.
  if (validate(JSON.parse(JSON.stringify(event)))) return [];
  return (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message ?? ""}`);
}
