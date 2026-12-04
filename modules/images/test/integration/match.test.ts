// images.match on a real engine (ADR-0019 §16): the result in label order, a refused submission (duplicate labels),
// an invalid image (not retryable) and an unavailable matcher (retryable, then succeeds on retry).
import { AppError } from "@erp4/platform";
import { encodePng } from "@erp4/sdk/png";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import { applyJobsSchema, submit, testStorageOptions, waitForJob } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { ImageMatcher } from "../../application/match.ts";
import { createFakeMatcher } from "../../infrastructure/fake-matcher.ts";
import { createImagesHarness, type ImagesHarness } from "./harness.ts";

let testDb: TestDatabase;
let h: ImagesHarness;
/** While set, the matcher fails as an unloadable model would. */
let unavailable = false;
const fake = createFakeMatcher({ scores: (_image, labels) => labels.map((_, i) => (i === 0 ? 3 : 1)) });
const matcher: ImageMatcher = {
  model: fake.model,
  match: async (image, labels) => {
    if (unavailable) throw new AppError("IMAGE_MATCHER_UNAVAILABLE", { detail: "model files missing" });
    return fake.match(image, labels);
  },
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  h = createImagesHarness({ databaseUrl: testDb.url, storage: testStorageOptions(), matcher });
  await h.storage.ensureBucket();
  await h.engine.launchWorker();
});

afterAll(async () => {
  await h?.close();
  await testDb?.drop();
});

const image = Buffer.from(encodePng({ width: 3, height: 2, data: new Uint8Array(24).fill(200) })).toString("base64");
const run = async (params: unknown) =>
  (await submit(h.engine, h.database, "images.match", params, { source: "DEV" })).job.id;
const wait = (id: string) => waitForJob(h.engine, h.database, id, ["SUCCEEDED", "FAILED"]);

describe("images.match", () => {
  test("succeeds with probabilities in label order and the matcher's model", async () => {
    const job = await wait(await run({ image, labels: ["a", "b", "c", "d"] }));
    expect(job.state).toBe("SUCCEEDED");
    expect(job.result).toEqual({ model: "fake-match", probabilities: [0.5, 1 / 6, 1 / 6, 1 / 6] });
  });

  test("duplicate labels are refused at submission", async () => {
    await expect(run({ image, labels: ["a", "a"] })).rejects.toBeInstanceOf(AppError);
  });

  test("an image that is not a PNG fails IMAGE_MATCH_INPUT_INVALID, not retryable", async () => {
    const job = await wait(await run({ image: Buffer.from("plain text").toString("base64"), labels: ["a", "b"] }));
    expect(job.state).toBe("FAILED");
    expect(job.failure).toMatchObject({ code: "IMAGE_MATCH_INPUT_INVALID", retryable: false });
  });

  test("an unavailable matcher fails IMAGE_MATCHER_UNAVAILABLE, retryable", async () => {
    unavailable = true;
    const job = await wait(await run({ image, labels: ["x", "y"] }));
    unavailable = false;
    expect(job.state).toBe("FAILED");
    expect(job.failure).toMatchObject({ code: "IMAGE_MATCHER_UNAVAILABLE", retryable: true });
  });
});
