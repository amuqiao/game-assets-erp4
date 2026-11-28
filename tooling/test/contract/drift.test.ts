// Drift (ADR-0005 §2): openapi.json and @erp4/api-types are regenerated from the routes and must equal the committed
// files; a difference means `pnpm contract:export` was not run in the same change.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { generateContract, OPENAPI_FILE, TYPES_FILE } from "../../contract.ts";

test("the committed openapi.json and api-types match what the routes generate", async () => {
  const contract = await generateContract();
  expect(readFileSync(OPENAPI_FILE, "utf8"), "run pnpm contract:export").toBe(contract.openapiJson);
  expect(readFileSync(TYPES_FILE, "utf8"), "run pnpm contract:export").toBe(contract.types);
});
