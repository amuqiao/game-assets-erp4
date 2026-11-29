// The thread pool's transfer list (ADR-0014 §4, ADR-0026 §5): a task's `transfer` moves input buffers to the thread
// (detached on the caller's side, not copied) and the task file moves its result back with `Piscina.move`.
import { defineComputeTask } from "@erp4/sdk";
import { afterAll, describe, expect, test } from "vitest";
import { createComputePool } from "../../src/infrastructure/compute.ts";

interface Input {
  readonly bytes: ArrayBuffer;
}
type Output = Uint8Array;

const file = new URL("./fixtures/bytes-task.ts", import.meta.url).href;
const moving = defineComputeTask<Input, Output>({
  id: "test.reverse",
  file,
  export: "reverse",
  transfer: (input) => [input.bytes],
});
const copying = defineComputeTask<Input, Output>({ id: "test.reverse-copy", file, export: "reverse" });

const pool = createComputePool(1);
afterAll(() => pool.close());

describe("ComputePool transfer list", () => {
  test("listed buffers move to the thread and the result moves back", async () => {
    const bytes = Uint8Array.of(1, 2, 3, 4).buffer;
    const output = await pool.run(moving, { bytes }, new AbortController().signal);
    expect(bytes.byteLength).toBe(0);
    expect([...output]).toEqual([4, 3, 2, 1]);
  });

  test("without a transfer list the input is copied and stays usable", async () => {
    const bytes = Uint8Array.of(5, 6).buffer;
    const output = await pool.run(copying, { bytes }, new AbortController().signal);
    expect(bytes.byteLength).toBe(2);
    expect([...output]).toEqual([6, 5]);
  });

  test("a buffer listed twice is refused before the task runs", async () => {
    const bytes = new ArrayBuffer(8);
    const twice = defineComputeTask<Input, Output>({ ...moving, transfer: (input) => [input.bytes, input.bytes] });
    await expect(pool.run(twice, { bytes }, new AbortController().signal)).rejects.toThrow();
  });
});
