// The HTTP server as every listener builds it: Fastify with zod validation (fastify-zod-openapi compilers), the
// OpenAPI document when asked, the request context, local access checks, problem+json handling, the
// multipart/form-data parser and the JSON Merge Patch parser, in that order. Multipart bodies are not attached: a
// route that accepts one reads its parts with its own limits (`request.parts({ limits })`, ADR-0018 §3).
import multipart from "@fastify/multipart";
import Fastify, { type FastifyServerOptions, LogController } from "fastify";
import { type FastifyZodOpenApiTypeProvider, serializerCompiler, validatorCompiler } from "fastify-zod-openapi";
import type { ErrorRegistry } from "../errors/registry.ts";
import { newId } from "../ids.ts";
import type { Logger } from "../logging/logger.ts";
import { type LocalAccessOptions, localAccessPlugin } from "./local-access.ts";
import { type OpenApiInfo, registerOpenApi } from "./openapi.ts";
import { problemsPlugin } from "./problems.ts";
import { REQUEST_ID_PATTERN, requestContextPlugin } from "./request-context.ts";

export interface HttpServerOptions {
  readonly logger: Logger;
  readonly errors: ErrorRegistry;
  readonly access?: LocalAccessOptions;
  /** Largest request body in bytes (Fastify default 1 MiB). */
  readonly bodyLimit?: number;
  /** Publishes the OpenAPI document of the routes registered afterwards (`app.swagger()`). */
  readonly openapi?: OpenApiInfo;
}

/** Fastify options shared by every listener: our request ids, our logger without Fastify's own request lines. */
export function fastifyOptions(logger: Logger, bodyLimit?: number): FastifyServerOptions {
  return {
    loggerInstance: logger,
    // Fastify's own request lines are off: the request context plugin logs one completion line per request.
    logController: new LogController({ disableRequestLogging: true }),
    requestIdHeader: false,
    genReqId: (request) => {
      const given = request.headers["x-request-id"];
      return typeof given === "string" && REQUEST_ID_PATTERN.test(given) ? given : newId();
    },
    // The ambient context adds request_id to every line (pino mixin); Fastify's own reqId binding would repeat it.
    childLoggerFactory: (parent, _bindings, childOptions) => parent.child({}, childOptions),
    ...(bodyLimit === undefined ? {} : { bodyLimit }),
  };
}

function baseServer(options: HttpServerOptions) {
  const app = Fastify(
    fastifyOptions(options.logger, options.bodyLimit),
  ).withTypeProvider<FastifyZodOpenApiTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  return app;
}

/** A Fastify instance with zod schemas as its type provider. */
export type HttpServer = ReturnType<typeof baseServer>;

export async function createHttpServer(options: HttpServerOptions): Promise<HttpServer> {
  const app = baseServer(options);
  if (options.openapi !== undefined) await registerOpenApi(app, options.openapi);
  await app.register(requestContextPlugin);
  await app.register(localAccessPlugin, options.access ?? {});
  await app.register(problemsPlugin, { errors: options.errors });
  await app.register(multipart);
  // JSON Merge Patch bodies (RFC 7396, ADR-0040 §1.2 `PATCH`) are JSON: parsed like application/json, same guards.
  app.addContentTypeParser(
    "application/merge-patch+json",
    { parseAs: "string" },
    app.getDefaultJsonParser("error", "error"),
  );
  return app;
}
