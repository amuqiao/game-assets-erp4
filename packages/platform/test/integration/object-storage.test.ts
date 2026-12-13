import { testServices, uniqueBucketName } from "@erp4/testkit";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { blobKey, createS3Storage, type S3Storage, sha256Hex } from "../../src/storage/object-storage.ts";

let storage: S3Storage;
const bytes = (text: string) => new TextEncoder().encode(text);

beforeAll(async () => {
  const { s3 } = testServices();
  storage = createS3Storage({ ...s3, forcePathStyle: true, bucket: uniqueBucketName() });
  expect(await storage.ensureBucket()).toBe("created");
  expect(await storage.ensureBucket()).toBe("exists");
});

afterAll(() => storage.close());

describe("S3 object storage", () => {
  test("putIfAbsent writes once and never overwrites", async () => {
    expect(await storage.putIfAbsent("exports/a/one.txt", bytes("first"), "text/plain")).toBe("created");
    expect(await storage.putIfAbsent("exports/a/one.txt", bytes("second"), "text/plain")).toBe("exists");
    expect(new TextDecoder().decode((await storage.readBytes("exports/a/one.txt")) ?? new Uint8Array())).toBe("first");
  });

  test("put replaces what is under the key", async () => {
    await storage.put("exports/c/one.txt", bytes("first"), "text/plain");
    await storage.put("exports/c/one.txt", bytes("second"), "text/plain");
    const object = await storage.openStream("exports/c/one.txt");
    expect(object?.media_type).toBe("text/plain");
    expect(new TextDecoder().decode((await storage.readBytes("exports/c/one.txt")) ?? new Uint8Array())).toBe("second");
  });

  test("list returns every object under a prefix with its modification time", async () => {
    await storage.put("exports/d/a.txt", bytes("a"), "text/plain");
    await storage.put("exports/d/b.txt", bytes("b"), "text/plain");
    await storage.put("exports/dx/c.txt", bytes("c"), "text/plain");
    const listed = await storage.list("exports/d/");
    expect(listed.map((o) => o.key).sort()).toEqual(["exports/d/a.txt", "exports/d/b.txt"]);
    for (const object of listed) expect(object.last_modified).toBeInstanceOf(Date);
    expect(await storage.list("exports/none/")).toEqual([]);
  });

  test("putBlob stores content-addressed and returns the reference", async () => {
    const body = bytes("pixel data");
    const ref = await storage.putBlob(body, "image/png");
    expect(ref).toEqual({ sha256: sha256Hex(body), size_bytes: body.byteLength, media_type: "image/png" });
    expect(blobKey(ref.sha256)).toBe(`blobs/sha256/${ref.sha256.slice(0, 2)}/${ref.sha256}`);
    expect(await storage.putBlob(body, "image/png")).toEqual(ref);
  });

  test("openStream with a range streams only those bytes, reporting their length", async () => {
    const body = new Uint8Array(1000).map((_, i) => i % 251);
    const ref = await storage.putBlob(body, "application/octet-stream");
    const read = async (range: { start: number; end: number }) => {
      const object = await storage.openStream(blobKey(ref.sha256), range);
      const chunks: Buffer[] = [];
      for await (const chunk of object?.body ?? []) chunks.push(chunk as Buffer);
      return { size: object?.size_bytes, bytes: Buffer.concat(chunks) };
    };
    const middle = await read({ start: 10, end: 19 });
    expect(middle.size).toBe(10);
    expect(middle.bytes.equals(Buffer.from(body.subarray(10, 20)))).toBe(true);
    const tail = await read({ start: 990, end: 999 });
    expect(tail.bytes.equals(Buffer.from(body.subarray(990)))).toBe(true);
    const single = await read({ start: 0, end: 0 });
    expect([single.size, single.bytes[0]]).toEqual([1, body[0]]);
    expect(await storage.openStream("exports/missing", { start: 0, end: 1 })).toBeNull();
  });

  test("openStream streams the object with its length and media type", async () => {
    const body = new Uint8Array(256 * 1024).map((_, i) => i % 251);
    const ref = await storage.putBlob(body, "application/octet-stream");
    const object = await storage.openStream(blobKey(ref.sha256));
    expect(object?.size_bytes).toBe(body.byteLength);
    expect(object?.media_type).toBe("application/octet-stream");
    const chunks: Buffer[] = [];
    for await (const chunk of object?.body ?? []) chunks.push(chunk as Buffer);
    expect(sha256Hex(Buffer.concat(chunks))).toBe(ref.sha256);
  });

  test("a missing key reads as null and deleting it is not an error", async () => {
    expect(await storage.openStream("exports/missing")).toBeNull();
    expect(await storage.readBytes("exports/missing")).toBeNull();
    await expect(storage.delete("exports/missing")).resolves.toBeUndefined();
  });

  test("delete removes the object", async () => {
    await storage.putIfAbsent("exports/b/x.bin", bytes("x"), "application/octet-stream");
    await storage.delete("exports/b/x.bin");
    expect(await storage.readBytes("exports/b/x.bin")).toBeNull();
  });

  test("blob keys need a lowercase hex SHA-256", () => {
    expect(() => blobKey("ABC")).toThrow();
  });
});
