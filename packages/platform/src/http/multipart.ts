// multipart/form-data bodies (ADR-0018 §3, @fastify/multipart registered by `createHttpServer`): a route that accepts
// one reads its parts in a `preValidation` hook with its own size limit, so the zod body schema then validates the
// whole request like any other body. Fields keep their text; file parts become `{ bytes, media_type }` (the part's
// `Content-Type`). A file over the limit answers 413 `PAYLOAD_TOO_LARGE`.
import type { FastifyRequest } from "fastify";
import { AppError } from "../errors/app-error.ts";

/** A file part as the route sees it. */
export interface UploadedPart {
  readonly bytes: Uint8Array;
  readonly media_type: string;
}

export function isUploadedPart(value: unknown): value is UploadedPart {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as UploadedPart).bytes instanceof Uint8Array &&
    typeof (value as UploadedPart).media_type === "string"
  );
}

/** Parts beyond this many are refused by the parser (413). */
const MAX_PARTS = 20;

function isFrameworkError(error: unknown): boolean {
  return error instanceof Error && typeof (error as { code?: unknown }).code === "string" && "statusCode" in error;
}

/** A `preValidation` hook that reads the multipart body into `request.body` (each file at most `maxBytes`). */
export function multipartBody(maxBytes: number) {
  return async function readMultipartBody(request: FastifyRequest): Promise<void> {
    if (!request.isMultipart())
      throw new AppError("INVALID_REQUEST", {
        errors: [{ pointer: "/headers/content-type", code: "NOT_ALLOWED", message: "须为 multipart/form-data" }],
      });
    const body: Record<string, unknown> = {};
    try {
      for await (const part of request.parts({ limits: { fileSize: maxBytes, parts: MAX_PARTS } })) {
        if (Object.hasOwn(body, part.fieldname)) {
          if (part.type === "file") await part.toBuffer();
          throw new AppError("INVALID_REQUEST", {
            errors: [{ pointer: `/${part.fieldname}`, code: "DUPLICATE", message: "表单部分重复" }],
          });
        }
        body[part.fieldname] =
          part.type === "file"
            ? ({ bytes: new Uint8Array(await part.toBuffer()), media_type: part.mimetype } satisfies UploadedPart)
            : part.value;
      }
    } catch (error) {
      if (error instanceof AppError || isFrameworkError(error)) throw error;
      // The form itself is malformed (unexpected end, bad boundary...): a client error, the cause kept.
      throw new AppError("INVALID_REQUEST", { detail: "multipart/form-data 格式不对", cause: error });
    }
    request.body = body;
  };
}
