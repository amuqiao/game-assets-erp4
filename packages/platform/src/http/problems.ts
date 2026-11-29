// Error handling (ADR-0008): every failure leaves as application/problem+json with the registry's title and the
// request id. Validation failures become 400 INVALID_REQUEST with field errors; unforeseen errors become 500 without
// internal details, logged with their cause.
import type { FastifyError, FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { AppError } from "../errors/app-error.ts";
import { fieldErrorsFromZod } from "../errors/field-errors.ts";
import {
  internalProblem,
  PROBLEM_CONTENT_TYPE,
  type Problem,
  ProblemMappingError,
  problemOf,
} from "../errors/problem.ts";
import type { ErrorRegistry } from "../errors/registry.ts";
import { skipOverride } from "./plugin.ts";

/** Pointer prefix per request part: body pointers are relative to the body (ADR-0008), the others name their part. */
const PART_PREFIX: Readonly<Record<string, readonly string[]>> = {
  body: [],
  querystring: ["query"],
  params: ["path"],
  headers: ["headers"],
};

const REQUEST_PARTS = { body: "body", querystring: "query", params: "params", headers: "headers" } as const;

interface ValidationEntry {
  readonly params?: { readonly issue?: z.core.$ZodIssue };
}

function isFastifyError(error: unknown): error is FastifyError {
  return error instanceof Error && "code" in error;
}

/** The business error a framework error stands for, or undefined when it is not a client error. */
function asAppError(error: FastifyError, request: FastifyRequest): AppError | undefined {
  if (error.validation !== undefined && error.validationContext !== undefined) {
    const part = error.validationContext;
    const issues = (error.validation as readonly ValidationEntry[])
      .map((entry) => entry.params?.issue)
      .filter((issue): issue is z.core.$ZodIssue => issue !== undefined);
    const input = request[REQUEST_PARTS[part as keyof typeof REQUEST_PARTS] ?? "body"];
    return new AppError("INVALID_REQUEST", { errors: fieldErrorsFromZod(issues, input, PART_PREFIX[part] ?? [part]) });
  }
  switch (error.code) {
    case "FST_ERR_CTP_BODY_TOO_LARGE":
      return new AppError("PAYLOAD_TOO_LARGE");
    case "FST_ERR_CTP_INVALID_MEDIA_TYPE":
      return new AppError("INVALID_REQUEST", {
        errors: [{ pointer: "/headers/content-type", code: "NOT_ALLOWED", message: "不支持的请求内容类型" }],
      });
    case "FST_ERR_CTP_EMPTY_JSON_BODY":
    case "FST_ERR_CTP_INVALID_JSON_BODY":
      return new AppError("INVALID_REQUEST", {
        errors: [{ pointer: "", code: "TYPE_MISMATCH", message: "请求体不是合法的 JSON" }],
      });
  }
  // Upload limits (@fastify/multipart: file size, parts, files, fields) all answer 413.
  if (error.statusCode === 413) return new AppError("PAYLOAD_TOO_LARGE");
  // Other framework client errors (bad content length, malformed JSON surfaced as SyntaxError, ...).
  if (error.statusCode !== undefined && error.statusCode >= 400 && error.statusCode < 500)
    return new AppError("INVALID_REQUEST", { detail: error.message });
  return undefined;
}

function send(reply: FastifyReply, problem: Problem): FastifyReply {
  // A string payload bypasses the route's response serializer: problems have their own fixed shape.
  return reply.code(problem.status).type(PROBLEM_CONTENT_TYPE).send(JSON.stringify(problem));
}

export interface ProblemsOptions extends Record<string, unknown> {
  readonly errors: ErrorRegistry;
}

const plugin: FastifyPluginAsync<ProblemsOptions> = async (app, options) => {
  app.setErrorHandler((error: unknown, request, reply) => {
    const business = error instanceof AppError ? error : isFastifyError(error) ? asAppError(error, request) : undefined;
    if (business !== undefined) {
      try {
        return send(reply, problemOf(business, options.errors, request.id));
      } catch (mapping) {
        if (!(mapping instanceof ProblemMappingError)) throw mapping;
        request.log.error({ event: "http.problem_unmappable", err: mapping }, mapping.message);
        return send(reply, internalProblem(request.id));
      }
    }
    request.log.error({ event: "http.unhandled_error", err: error }, "unhandled error");
    return send(reply, internalProblem(request.id));
  });

  app.setNotFoundHandler((request, reply) =>
    send(reply, problemOf(new AppError("NOT_FOUND"), options.errors, request.id)),
  );
};

/** Installs the problem+json error and not-found handlers on the root instance. */
export const problemsPlugin = skipOverride(plugin);
