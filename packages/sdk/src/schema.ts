// zod → JSON Schema 2020-12 for parameters and results published in `params_schema` / `result_schema`.
import { z } from "zod";

export type JsonSchema = Record<string, unknown>;

/**
 * The JSON Schema of a parameter (`io: "input"`) or result (`io: "output"`) schema. Throws for anything JSON Schema
 * cannot express (transforms, dates...), which assembly validation reports.
 */
export function jsonSchemaOf(schema: z.ZodType, io: "input" | "output" = "input"): JsonSchema {
  return z.toJSONSchema(schema, { target: "draft-2020-12", io, unrepresentable: "throw" }) as JsonSchema;
}
