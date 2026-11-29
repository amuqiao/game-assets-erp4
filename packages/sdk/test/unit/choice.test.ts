// choice(): a titled enum for Job parameters (ADR-0011, ADR-0033).
import { expect, expectTypeOf, test } from "vitest";
import { choice, jsonSchemaOf, z } from "../../src/index.ts";

test("the value type is the union of the keys", () => {
  const mood = choice({ CALM: "平静", BRIGHT: "明快" });
  expectTypeOf<z.infer<typeof mood>>().toEqualTypeOf<"CALM" | "BRIGHT">();
  expect(mood.parse("BRIGHT")).toBe("BRIGHT");
  expect(mood.safeParse("平静").success).toBe(false);
  expect(mood.safeParse("GLOOMY").success).toBe(false);
});

test("the JSON Schema is one string offering each key as a const titled by its value, in declaration order", () => {
  const params = z.strictObject({
    mood: choice({ CALM: "平静", BRIGHT: "明快" }).default("CALM").meta({ title: "心情" }),
  });
  expect(jsonSchemaOf(params).properties).toEqual({
    mood: {
      default: "CALM",
      title: "心情",
      type: "string",
      oneOf: [
        { type: "string", const: "CALM", title: "平静" },
        { type: "string", const: "BRIGHT", title: "明快" },
      ],
    },
  });
});

test("a choice without values is refused", () => {
  expect(() => choice({})).toThrow("choice() needs at least one value");
});
