// multipart/form-data bodies (ADR-0018 §3, @fastify/multipart registered by `createHttpServer`): a route that accepts
// one reads its parts in a `preValidation` hook with its own size limit, so the zod body schema then validates the
// whole request like any other body. Fields keep their text; file parts become `{ bytes, media_type }` (the part's
// `Content-Type`). A file over the limit answers 413 `PAYLOAD_TOO_LARGE`. A route whose limit depends on what the form
// said first (I11: the product named in `metadata`, ADR-0042 §7) passes `limitFor`: it sees the fields read so far
// when a file part starts and may refuse it at once (a file before the field that decides its limit), in which case
// the rest of the body is not read and the connection is closed.
import type { FastifyReply, FastifyRequest } from "fastify";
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

/** Per-file limits decided by what the form said before the file. */
export interface MultipartLimits {
  /** The largest any file part may be (the parser's own cap): at least every value `limitFor` returns. */
  readonly ceiling: number;
  /** The limit of the file part `fieldname`, given the fields read before it; throws to refuse the part. */
  limitFor(fieldname: string, fields: Readonly<Record<string, unknown>>, request: FastifyRequest): number;
}

/** Reads a file part, refusing it (413) as soon as it grows past `limit` instead of buffering the rest. */
async function readFile(file: AsyncIterable<Buffer> & { truncated: boolean }, limit: number): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of file) {
    size += chunk.byteLength;
    if (size > limit) throw new AppError("PAYLOAD_TOO_LARGE", { detail: `文件超过 ${limit} 字节` });
    chunks.push(chunk);
  }
  if (file.truncated) throw new AppError("PAYLOAD_TOO_LARGE", { detail: `文件超过 ${limit} 字节` });
  return new Uint8Array(Buffer.concat(chunks));
}

/** A `preValidation` hook that reads the multipart body into `request.body` (each file at most its limit). */
export function multipartBody(limits: number | MultipartLimits) {
  const { ceiling, limitFor } = typeof limits === "number" ? { ceiling: limits, limitFor: () => limits } : limits;
  return async function readMultipartBody(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (!request.isMultipart())
      throw new AppError("INVALID_REQUEST", {
        errors: [{ pointer: "/headers/content-type", code: "NOT_ALLOWED", message: "须为 multipart/form-data" }],
      });
    const body: Record<string, unknown> = {};
    try {
      for await (const part of request.parts({ limits: { fileSize: ceiling, parts: MAX_PARTS } })) {
        if (Object.hasOwn(body, part.fieldname)) {
          if (part.type === "file") await part.toBuffer();
          throw new AppError("INVALID_REQUEST", {
            errors: [{ pointer: `/${part.fieldname}`, code: "DUPLICATE", message: "表单部分重复" }],
          });
        }
        if (part.type !== "file") {
          body[part.fieldname] = part.value;
          continue;
        }
        let limit: number;
        try {
          limit = limitFor(part.fieldname, body, request);
        } catch (error) {
          // Refused before reading it: the rest of the body is left unread, so the connection cannot be reused.
          void reply.header("connection", "close");
          throw error;
        }
        body[part.fieldname] = {
          bytes: await readFile(part.file, Math.min(limit, ceiling)),
          media_type: part.mimetype,
        } satisfies UploadedPart;
      }
    } catch (error) {
      if (error instanceof AppError || isFrameworkError(error)) {
        if (error instanceof AppError && error.code === "PAYLOAD_TOO_LARGE") void reply.header("connection", "close");
        throw error;
      }
      // The form itself is malformed (unexpected end, bad boundary...): a client error, the cause kept.
      throw new AppError("INVALID_REQUEST", { detail: "multipart/form-data 格式不对", cause: error });
    }
    request.body = body;
  };
}
