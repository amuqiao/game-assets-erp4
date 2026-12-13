// Object storage over the S3 protocol (ADR-0018; MinIO locally). The platform chooses the keys; tables store only the
// reference `{ sha256, size_bytes, media_type }`. Writes are idempotent: an object is written once (conditional write
// `If-None-Match: *`) and an existing key is left alone, so "write the object, then the row" can be retried safely.
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";

/** A content-addressed object as tables store it. */
export interface BlobRef {
  readonly sha256: string;
  readonly size_bytes: number;
  readonly media_type: string;
}

/** An inclusive byte range (HTTP `bytes=start-end`), already resolved against the object's size. */
export interface ObjectRange {
  readonly start: number;
  readonly end: number;
}

export interface ObjectStream {
  readonly body: Readable;
  /** The length of the stream: the whole object, or the requested range. */
  readonly size_bytes: number;
  readonly media_type: string;
}

/** One object of a listing. */
export interface ListedObject {
  readonly key: string;
  readonly last_modified: Date;
}

export interface ObjectStorage {
  /** Writes `body` under `key` unless the key exists; reports whether this call created it. */
  putIfAbsent(key: string, body: Uint8Array, mediaType: string): Promise<"created" | "exists">;
  /**
   * Writes `body` under `key`, replacing what is there (a Job's temporary file written again by a re-run step,
   * ADR-0014 §6); content-addressed objects use `putIfAbsent` / `putBlob`.
   */
  put(key: string, body: Uint8Array, mediaType: string): Promise<void>;
  /** Every object whose key starts with `prefix`, all pages (deleting Job temporary files, ADR-0018 §4). */
  list(prefix: string): Promise<ListedObject[]>;
  /** Writes `body` content-addressed (`blobs/sha256/<2>/<hash>`) and returns its reference. */
  putBlob(body: Uint8Array, mediaType: string): Promise<BlobRef>;
  /** Streams the object (or only `range`, inclusive and within the object), or null when the key does not exist. */
  openStream(key: string, range?: ObjectRange): Promise<ObjectStream | null>;
  /** Reads the whole object, or null when the key does not exist. */
  readBytes(key: string): Promise<Uint8Array | null>;
  /** Removes the object; removing a missing key is not an error (S3 semantics). */
  delete(key: string): Promise<void>;
}

export interface S3StorageOptions {
  readonly endpoint: string;
  readonly region: string;
  readonly forcePathStyle: boolean;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

export interface S3Storage extends ObjectStorage {
  /** Creates the bucket when it is missing (local set-up, tests); reports which happened. */
  ensureBucket(): Promise<"created" | "exists">;
  /** Checks the bucket is reachable (HeadBucket); throws the client's error when it is not (system status). */
  ping(): Promise<void>;
  /** Closes the client's sockets. */
  close(): void;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

export function sha256Hex(body: Uint8Array): string {
  return createHash("sha256").update(body).digest("hex");
}

/** The key of a content-addressed object (originals and reports, ADR-0018 §1). */
export function blobKey(sha256: string): string {
  if (!SHA256_HEX.test(sha256)) throw new Error("A blob key needs a lowercase hex SHA-256");
  return `blobs/sha256/${sha256.slice(0, 2)}/${sha256}`;
}

function statusOf(error: unknown): number | undefined {
  return error instanceof S3ServiceException ? error.$metadata.httpStatusCode : undefined;
}

export function createS3Storage(options: S3StorageOptions): S3Storage {
  const client = new S3Client({
    endpoint: options.endpoint,
    region: options.region,
    forcePathStyle: options.forcePathStyle,
    credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
  });
  const Bucket = options.bucket;

  async function putIfAbsent(key: string, body: Uint8Array, mediaType: string): Promise<"created" | "exists"> {
    try {
      await client.send(
        new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: mediaType, IfNoneMatch: "*" }),
      );
      return "created";
    } catch (error) {
      if (statusOf(error) === 412) return "exists";
      throw error;
    }
  }

  async function openStream(key: string, range?: ObjectRange): Promise<ObjectStream | null> {
    try {
      const out = await client.send(
        new GetObjectCommand({
          Bucket,
          Key: key,
          ...(range === undefined ? {} : { Range: `bytes=${range.start}-${range.end}` }),
        }),
      );
      if (!(out.Body instanceof Readable)) throw new Error(`Object ${key} came back without a Node stream body`);
      if (out.ContentLength === undefined || out.ContentType === undefined)
        throw new Error(`Object ${key} came back without its length or media type`);
      return { body: out.Body, size_bytes: out.ContentLength, media_type: out.ContentType };
    } catch (error) {
      if (error instanceof NoSuchKey) return null;
      throw error;
    }
  }

  return {
    putIfAbsent,
    async put(key, body, mediaType) {
      await client.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: mediaType }));
    },
    async list(prefix) {
      const listed: ListedObject[] = [];
      let token: string | undefined;
      do {
        const out = await client.send(
          new ListObjectsV2Command({
            Bucket,
            Prefix: prefix,
            ...(token === undefined ? {} : { ContinuationToken: token }),
          }),
        );
        for (const object of out.Contents ?? []) {
          if (object.Key === undefined || object.LastModified === undefined)
            throw new Error(`A listing of ${prefix} returned an object without its key or modification time`);
          listed.push({ key: object.Key, last_modified: object.LastModified });
        }
        token = out.IsTruncated === true ? out.NextContinuationToken : undefined;
      } while (token !== undefined);
      return listed;
    },
    async putBlob(body, mediaType) {
      const sha256 = sha256Hex(body);
      await putIfAbsent(blobKey(sha256), body, mediaType);
      return { sha256, size_bytes: body.byteLength, media_type: mediaType };
    },
    openStream,
    async readBytes(key) {
      const object = await openStream(key);
      if (object === null) return null;
      const chunks: Buffer[] = [];
      for await (const chunk of object.body) chunks.push(chunk as Buffer);
      return new Uint8Array(Buffer.concat(chunks));
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
    async ensureBucket() {
      try {
        await client.send(new HeadBucketCommand({ Bucket }));
        return "exists";
      } catch (error) {
        if (statusOf(error) !== 404) throw error;
      }
      await client.send(new CreateBucketCommand({ Bucket }));
      return "created";
    },
    async ping() {
      await client.send(new HeadBucketCommand({ Bucket }));
    },
    close() {
      client.destroy();
    },
  };
}
