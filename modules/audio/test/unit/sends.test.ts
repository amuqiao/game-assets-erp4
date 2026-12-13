// The process's in-flight sends (ADR-0042 §7, ADR-0019 §3): one entry per call while its pipeline runs; stopping refuses new sends
// and waits for the table to empty, at most the given bound (here a delay the test controls, no real waiting).
import { expect, test } from "vitest";
import { createAudioSends } from "../../application/sends.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("an entry lives while its pipeline runs, whether it succeeds or fails", async () => {
  const sends = createAudioSends({ bootId: "boot" });
  const ok = deferred<string>();
  const failing = deferred<string>();
  sends.track("j1", 0, 1, ok.promise);
  sends.track("j2", 0, 2, failing.promise);
  expect(sends.get("j1", 0)?.attempt).toBe(1);
  expect(() => sends.track("j1", 0, 3, Promise.resolve())).toThrow(/in flight already/);
  ok.resolve("e");
  failing.reject(new Error("lost"));
  await Promise.allSettled([ok.promise, failing.promise]);
  await Promise.resolve();
  expect(sends.keys()).toEqual([]);
});

test("stop refuses new sends at once and resolves when the table empties", async () => {
  const sends = createAudioSends({ delay: () => new Promise(() => undefined) });
  const send = deferred<string>();
  sends.track("j1", 0, 1, send.promise);
  const stopped = sends.stop(180_000);
  expect(sends.stopping).toBe(true);
  send.resolve("e");
  expect(await stopped).toBe(true);
});

test("stop gives up after the bound and reports what is still in flight", async () => {
  const bound = deferred<void>();
  const sends = createAudioSends({ delay: () => bound.promise });
  sends.track("j1", 0, 1, new Promise(() => undefined));
  const stopped = sends.stop(180_000);
  bound.resolve();
  expect(await stopped).toBe(false);
  expect(sends.keys()).toEqual(["j1:0"]);
});

test("stop with nothing in flight resolves at once", async () => {
  expect(await createAudioSends().stop(1)).toBe(true);
});
