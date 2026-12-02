// The worker's in-flight text requests (ADR-0015 §8): counted while they run, drained on stop, refused once stopping.
import { expect, test } from "vitest";
import { createTextSends } from "../../application/sends.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("a request counts while it runs, whether it succeeds or fails", async () => {
  const sends = createTextSends();
  const ok = deferred<string>();
  const failing = deferred<string>();
  const first = sends.run(() => ok.promise);
  const second = sends.run(() => failing.promise);
  expect(sends.inFlight).toBe(2);
  ok.resolve("text");
  failing.reject(new Error("lost"));
  await expect(first).resolves.toBe("text");
  await expect(second).rejects.toThrow("lost");
  await Promise.resolve();
  expect(sends.inFlight).toBe(0);
});

test("stop refuses new requests at once and resolves when the requests in flight settle", async () => {
  const sends = createTextSends({ delay: () => new Promise(() => undefined) });
  const request = deferred<string>();
  const running = sends.run(() => request.promise);
  const stopped = sends.stop(180_000);
  expect(sends.stopping).toBe(true);
  request.resolve("text");
  await running;
  expect(await stopped).toBe(true);
});

test("stop gives up at the bound and reports what is still in flight; with nothing in flight it is immediate", async () => {
  const idle = createTextSends();
  expect(await idle.stop(180_000)).toBe(true);
  const sends = createTextSends({ delay: async () => undefined });
  void sends.run(() => new Promise(() => undefined));
  expect(await sends.stop(180_000)).toBe(false);
  expect(sends.inFlight).toBe(1);
});
