// Contract coverage (ADR-0011 §1, ADR-0037 §1): every enum schema of the delivered contract is worded value for value
// in `dicts/`, or explicitly listed as never shown as a word.
import spec from "@erp4/api-types/openapi.json";
import { expect, test } from "vitest";
import { DICTS, NOT_WORDED } from "../src/dicts/index.ts";

const enumSchemas = Object.entries(spec.components.schemas as Record<string, { enum?: string[] }>).flatMap(
  ([name, schema]) => (Array.isArray(schema.enum) ? [[name, schema.enum] as const] : []),
);

test("the contract has enum schemas to cover", () => {
  expect(enumSchemas.length).toBeGreaterThan(5);
});

test.each(enumSchemas)("enum %s is worded value for value or exempt", (name, values) => {
  if (name in NOT_WORDED) {
    expect(DICTS[name]).toBeUndefined();
    return;
  }
  const dict = DICTS[name];
  expect(dict, `${name} has no dictionary in apps/web/src/dicts`).toBeDefined();
  expect(Object.keys(dict ?? {}).sort()).toEqual([...values].sort());
  for (const entry of Object.values(dict ?? {})) expect(entry.title).not.toBe("");
});

test("the index names no schema the contract lacks", () => {
  const names = new Set(enumSchemas.map(([name]) => name));
  expect([...Object.keys(DICTS), ...Object.keys(NOT_WORDED)].filter((name) => !names.has(name))).toEqual([]);
});
