// fake-schema (ADR-0019 §11): free text as `fake:<digest>`; JSON as a valid instance of the requested schema —
// every property, `minItems` elements, enums spread over an array's elements, strings unique per position, numbers at
// `minimum`, the first `anyOf` branch, local `$ref`s — the same bytes for the same request, a refused `pattern`.
import { AppError } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import type { TextRequest } from "../../application/ports.ts";
import { createFakeTextProvider, fakeOutcome } from "../../infrastructure/fake-provider.ts";

const signal = new AbortController().signal;
const json = (schema: Record<string, unknown>, content = "theme"): TextRequest => ({
  model: "fake-schema",
  messages: [
    { role: "system", content: "plan" },
    { role: "user", content },
  ],
  output: { kind: "JSON", name: "plan", schema },
  max_output_tokens: 1_000,
});

const textOf = (request: TextRequest) => {
  const outcome = fakeOutcome(request);
  if (outcome.kind !== "COMPLETED") throw new Error(outcome.kind);
  return outcome.text;
};

const COLORS = ["red", "green", "blue", "black", "white"];
const schema = {
  type: "object",
  additionalProperties: false,
  required: ["items", "title", "size", "choice", "flag", "nothing"],
  properties: {
    items: {
      type: "array",
      minItems: 4,
      maxItems: 6,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "color", "parts"],
        properties: {
          name: { type: "string" },
          color: { $ref: "#/$defs/color" },
          parts: { type: "array", minItems: 2, items: { type: "string", enum: COLORS } },
        },
      },
    },
    title: { type: "string" },
    size: { type: "integer", minimum: 3 },
    choice: { anyOf: [{ type: "number" }, { type: "string" }] },
    flag: { type: "boolean" },
    nothing: { type: "null" },
  },
  $defs: { color: { type: "string", enum: COLORS } },
};

describe("free text", () => {
  test("fake:<16 hex of the messages' digest>, the same for the same messages", () => {
    const request: TextRequest = { ...json({}), output: { kind: "TEXT" } };
    expect(textOf(request)).toMatch(/^fake:[0-9a-f]{16}$/);
    expect(textOf(request)).toBe(textOf(request));
    expect(textOf({ ...request, messages: [{ role: "user", content: "other" }] })).not.toBe(textOf(request));
  });
});

describe("JSON instance", () => {
  const plan = JSON.parse(textOf(json(schema)));

  test("every property, minItems elements, numbers at minimum, the first anyOf branch", () => {
    expect(Object.keys(plan)).toEqual(["items", "title", "size", "choice", "flag", "nothing"]);
    expect(plan.items).toHaveLength(4);
    expect(plan.items[0].parts).toHaveLength(2);
    expect(plan).toMatchObject({ size: 3, choice: 0, flag: false, nothing: null });
  });

  test("enums take (h + k) mod n: elements of one array get different values, $ref resolved", () => {
    const colors = plan.items.map((i: { color: string }) => i.color);
    expect(new Set(colors).size).toBe(4);
    for (const color of colors) expect(COLORS).toContain(color);
    const start = COLORS.indexOf(colors[0]);
    expect(colors).toEqual([0, 1, 2, 3].map((k) => COLORS[(start + k) % COLORS.length]));
    // The parts array starts again at k = 0: its first part has the same color as the first element.
    expect(plan.items[1].parts[0]).toBe(colors[0]);
  });

  test("strings are <property>-<8 hex>, unique per position", () => {
    const names = plan.items.map((i: { name: string }) => i.name);
    for (const name of names) expect(name).toMatch(/^name-[0-9a-f]{8}$/);
    expect(new Set(names).size).toBe(names.length);
    expect(plan.title).toMatch(/^title-[0-9a-f]{8}$/);
  });

  test("deterministic: same request, same bytes; another request, another instance", () => {
    expect(textOf(json(schema))).toBe(textOf(json(schema)));
    expect(textOf(json(schema, "other theme"))).not.toBe(textOf(json(schema)));
  });

  test("usage from the characters (÷ 4), no cached or reasoning tokens", () => {
    const outcome = fakeOutcome(json(schema));
    if (outcome.kind !== "COMPLETED") throw new Error(outcome.kind);
    expect(outcome.usage).toEqual({
      input_tokens: Math.ceil("plantheme".length / 4),
      cached_input_tokens: 0,
      output_tokens: Math.ceil(outcome.text.length / 4),
      reasoning_tokens: 0,
    });
  });

  test("a pattern is refused with TEXT_PARAM_UNSUPPORTED", () => {
    const withPattern = { type: "object", properties: { code: { type: "string", pattern: "^[A-Z]+$" } } };
    expect(() => fakeOutcome(json(withPattern))).toThrow(AppError);
    try {
      fakeOutcome(json(withPattern));
    } catch (error) {
      expect((error as AppError).code).toBe("TEXT_PARAM_UNSUPPORTED");
    }
  });
});

test("a script decides the outcome, `made` is the fake's own answer", async () => {
  const provider = createFakeTextProvider({
    script: async (request, made) =>
      request.messages.some((m) => m.content === "refuse") ? { kind: "REJECTED", status: 429 } : made(),
  });
  expect(await provider.generate(json(schema, "refuse"), signal)).toEqual({ kind: "REJECTED", status: 429 });
  expect(await provider.generate(json(schema), signal)).toEqual(fakeOutcome(json(schema)));
});
