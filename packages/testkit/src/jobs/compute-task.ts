// A CPU task for `ctx.compute` tests, loaded by a piscina thread (Node strips the types itself).
import { setTimeout as sleep } from "node:timers/promises";

export async function slowDouble(input: { readonly ms: number; readonly value: number }): Promise<{ value: number }> {
  await sleep(input.ms);
  return { value: input.value * 2 };
}
