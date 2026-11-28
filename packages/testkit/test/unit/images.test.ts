import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { MINIO_IMAGE, POSTGRES_IMAGE } from "../../src/images.ts";

test("test containers use the images compose.yaml pins", () => {
  const compose = readFileSync(new URL("../../../../compose.yaml", import.meta.url), "utf8");
  const images = [...compose.matchAll(/^\s+image:\s*(\S+)\s*$/gm)].map((m) => m[1]);
  expect(images).toEqual([POSTGRES_IMAGE, MINIO_IMAGE]);
});
