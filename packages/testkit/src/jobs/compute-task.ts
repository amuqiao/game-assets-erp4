// A CPU task for `ctx.compute` tests, loaded by a piscina thread (Node strips the types itself).
import { setTimeout as sleep } from "node:timers/promises";

export async function slowDouble(input: { readonly ms: number; readonly value: number }): Promise<{ value: number }> {
  await sleep(input.ms);
  return { value: input.value * 2 };
}

/** A task whose code is wrong: a plain `Error` inside the thread. */
export function throwPlain(): never {
  throw new Error("solver diverged");
}

/** A task whose thread dies (the process.exit of a worker thread ends that thread only). */
export function crashThread(): never {
  process.exit(1);
}
