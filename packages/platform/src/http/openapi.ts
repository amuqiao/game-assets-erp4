// The OpenAPI 3.1 document (ADR-0005): fastify-zod-openapi renders the routes' zod schemas, @fastify/swagger assembles
// the document. Conventions from the M1 verification (ADR-0004): integers carry `format` (int32 / int64), numbers
// `double`; date-time drops zod's long pattern; `style` / `explode` move onto the Parameter Object; a custom method that
// rendered as a path parameter (`{id}:{verb}`) fails loudly. Registered before any route.
import fastifySwagger from "@fastify/swagger";
import type { FastifyInstance } from "fastify";
import { fastifyZodOpenApiPlugin, fastifyZodOpenApiTransformers } from "fastify-zod-openapi";

export interface OpenApiInfo {
  readonly title: string;
  readonly version: string;
  readonly description?: string;
}

type JsonObject = Record<string, unknown>;

/** zod's integer formats → OpenAPI formats (Zalando #171): `safeint` is a JS safe integer, published as int64. */
const INTEGER_FORMATS: Readonly<Record<string, string>> = { int32: "int32", int64: "int64", safeint: "int64" };

function overrideSchema({ jsonSchema, zodSchema }: { jsonSchema: JsonObject; zodSchema: unknown }): void {
  const def = (zodSchema as { _zod?: { def?: { format?: string } } })._zod?.def;
  const format = def?.format === undefined ? undefined : INTEGER_FORMATS[def.format];
  if (format !== undefined) {
    jsonSchema.format = format;
    // The format says it; zod's ±(2^53−1) bounds of a safe integer add nothing.
    if (def?.format === "safeint") {
      if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) delete jsonSchema.maximum;
      if (jsonSchema.minimum === Number.MIN_SAFE_INTEGER) delete jsonSchema.minimum;
    }
  } else if (jsonSchema.type === "number" && jsonSchema.format === undefined) jsonSchema.format = "double";
  if (jsonSchema.format === "date-time") delete jsonSchema.pattern;
}

interface ParameterObject {
  schema?: JsonObject;
  style?: unknown;
  explode?: unknown;
}

/** Hoists `style` / `explode` onto parameters and rejects custom methods rendered as path parameters. */
export function fixOpenApiDocument<T>(document: T): T {
  const paths = (document as { paths?: Record<string, Record<string, { parameters?: ParameterObject[] }>> }).paths;
  for (const [path, item] of Object.entries(paths ?? {})) {
    if (/\}:\{/.test(path))
      throw new Error(`Custom method rendered as a path parameter: ${path} (write it as :id([^:/]+)::verb)`);
    for (const operation of Object.values(item))
      for (const parameter of operation.parameters ?? []) {
        const schema = parameter.schema;
        if (schema === undefined) continue;
        for (const key of ["style", "explode"] as const)
          if (key in schema) {
            parameter[key] = schema[key];
            delete schema[key];
          }
      }
  }
  return document;
}

/** Registers the OpenAPI plugins on `app`; call before registering routes. `app.swagger()` then returns the document. */
export async function registerOpenApi(app: FastifyInstance, info: OpenApiInfo): Promise<void> {
  await app.register(fastifyZodOpenApiPlugin, { documentOpts: { override: overrideSchema } });
  await app.register(fastifySwagger, {
    openapi: { openapi: "3.1.0", info: { ...info } },
    transform: fastifyZodOpenApiTransformers.transform,
    transformObject: (options) => fixOpenApiDocument(fastifyZodOpenApiTransformers.transformObject(options)),
  });
}
