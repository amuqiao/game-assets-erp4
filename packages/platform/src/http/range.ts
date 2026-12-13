// Byte-range delivery of stored objects (RFC 9110 §14, ADR-0042 §12): one `bytes` range answers 206 with
// `Content-Range`, an unsatisfiable one answers 416, anything the RFC says to ignore (several ranges, other units,
// malformed values, a failed `If-Range`) answers the whole object with 200. Every answer carries `Accept-Ranges`.
import { Readable } from "node:stream";
import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../errors/app-error.ts";
import type { ObjectRange, ObjectStream } from "../storage/object-storage.ts";

export type RangeDecision =
  | { readonly kind: "whole" }
  | { readonly kind: "partial"; readonly range: ObjectRange }
  | { readonly kind: "unsatisfiable" };

const SPEC = /^bytes=(\d*)-(\d*)$/;

/**
 * Decides what to send for a `Range` header over an object of `size` bytes. `ifRange` is the `If-Range` header: only
 * an entity tag equal to `etag` (strong comparison) keeps the range; a date or another tag sends the whole object.
 */
export function decideRange(
  range: string | undefined,
  ifRange: string | undefined,
  etag: string,
  size: number,
): RangeDecision {
  if (range === undefined) return { kind: "whole" };
  if (ifRange !== undefined && ifRange.trim() !== etag) return { kind: "whole" };
  const match = SPEC.exec(range.trim());
  if (match === null) return { kind: "whole" }; // other units, several ranges, malformed: ignored
  const [, first = "", last = ""] = match;
  if (first === "") {
    if (last === "") return { kind: "whole" };
    const suffix = Number(last);
    if (suffix === 0 || size === 0) return { kind: "unsatisfiable" };
    return { kind: "partial", range: { start: Math.max(0, size - suffix), end: size - 1 } };
  }
  const start = Number(first);
  const end = last === "" ? Number.POSITIVE_INFINITY : Number(last);
  if (end < start) return { kind: "whole" }; // last before first is invalid syntax: ignored
  if (start >= size) return { kind: "unsatisfiable" };
  return { kind: "partial", range: { start, end: Math.min(end, size - 1) } };
}

/** What the range logic reads of a request (route handlers pass theirs, whatever its schema types are). */
export type RangeRequest = Pick<FastifyRequest, "headers" | "method">;

export interface RangedObject {
  /** The entity tag of the object (quoted). */
  readonly etag: string;
  readonly size_bytes: number;
  /** Opens the object, or only the byte range when given; null when the object is missing (the caller's problem). */
  open(range: ObjectRange | undefined): Promise<ObjectStream | null>;
  /** The error for a missing object. */
  missing(): Error;
}

/**
 * Sends the object as 200 or 206, or throws 416 (`RANGE_NOT_SATISFIABLE`, with a `Content-Range` of the form
 * `bytes`, star, slash, size). The caller sets the other headers (type, caching, disposition) beforehand. A HEAD
 * request never opens the object.
 */
export async function sendRanged(
  request: RangeRequest,
  reply: FastifyReply,
  object: RangedObject,
): Promise<FastifyReply> {
  const { size_bytes: size } = object;
  const decision = decideRange(
    request.headers.range,
    request.headers["if-range"] as string | undefined,
    object.etag,
    size,
  );
  reply.header("accept-ranges", "bytes");
  if (decision.kind === "unsatisfiable") {
    reply.header("content-range", `bytes */${size}`);
    throw new AppError("RANGE_NOT_SATISFIABLE", { detail: `Range ${request.headers.range} 超出 ${size} 字节` });
  }
  const range = decision.kind === "partial" ? decision.range : undefined;
  const length = range === undefined ? size : range.end - range.start + 1;
  if (range !== undefined) reply.code(206).header("content-range", `bytes ${range.start}-${range.end}/${size}`);
  reply.header("content-length", length);
  // Fastify's generated HEAD route replaces `Content-Length` when the payload is a string or empty, but keeps it for
  // a stream it discards; an empty stream gives HEAD the length of the GET without opening the object.
  if (request.method === "HEAD") return reply.send(Readable.from([]));
  const opened = await object.open(range);
  if (opened === null) throw object.missing();
  // The schema shows the bytes as an OpenAPI binary string; Fastify streams the object's body.
  return reply.send(opened.body as Readable);
}
