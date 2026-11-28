// Request context plugin (ADR-0021 §2, ADR-0022 §2): every request runs inside its own AsyncLocalStorage context with
// `request_id` (from `X-Request-Id`, or generated) and `source` (from `X-Client`); the id is echoed on every response.
// The route's `game_id` joins the context once parameters are parsed; one completion line is logged per request.
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { currentContext, type RequestContext, runInContext } from "../context/request-context.ts";
import { AppError } from "../errors/app-error.ts";
import { CLIENT_KINDS, type ClientKind } from "../shared/enums.ts";
import { skipOverride } from "./plugin.ts";

/** Accepted `X-Request-Id` values: 1–128 characters of `A-Za-z0-9._:-`. */
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export function isClientKind(value: unknown): value is ClientKind {
  return typeof value === "string" && (CLIENT_KINDS as readonly string[]).includes(value);
}

function header(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

const plugin: FastifyPluginAsync = async (app) => {
  app.addHook("onRequest", (request: FastifyRequest, reply: FastifyReply, done: (error?: Error) => void) => {
    reply.header("x-request-id", request.id);
    const context: RequestContext = { request_id: request.id };
    const client = header(request, "x-client");
    if (isClientKind(client)) context.source = client;
    const given = header(request, "x-request-id");
    runInContext(context, () => {
      if (given !== undefined && !REQUEST_ID_PATTERN.test(given))
        done(
          new AppError("INVALID_REQUEST", {
            errors: [
              { pointer: "/headers/x-request-id", code: "PATTERN_MISMATCH", message: "须为 1–128 个字母、数字或 ._:-" },
            ],
          }),
        );
      else done();
    });
  });

  app.addHook("preHandler", async (request) => {
    const params = request.params as Record<string, unknown> | undefined;
    const context = currentContext();
    if (context !== undefined && typeof params?.game_id === "string") context.game_id = params.game_id;
  });

  app.addHook("onResponse", async (request, reply) => {
    request.log.info(
      {
        event: "http.request_completed",
        method: request.method,
        url: request.url,
        status: reply.statusCode,
        duration_ms: Math.round(reply.elapsedTime),
      },
      "request completed",
    );
  });
};

/** Registers the request context hooks on the root instance (not encapsulated). */
export const requestContextPlugin = skipOverride(plugin);
