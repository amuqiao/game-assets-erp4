import { GameFailure } from "@erp4/sdk";
// A thread-pool task for the compute tests: reverses the bytes it received and moves the new buffer back (`move`
// takes a transferable value itself: an ArrayBuffer or a typed array, not an object holding one).
import { move } from "piscina";

export function reverse(input: { readonly bytes: ArrayBuffer }) {
  return move(Uint8Array.from(new Uint8Array(input.bytes)).reverse()) as unknown;
}

/** A task whose code is wrong: a plain `Error`. */
export function boom(): never {
  throw new Error("solver diverged");
}

/** A task that fails with a business code (an AppError's name, code and detail; the class itself does not travel). */
export function coded(): never {
  throw Object.assign(new Error("ITEM_X: no room"), { name: "AppError", code: "ITEM_X", detail: "no room" });
}

/** A task whose thread dies. */
export function crash(): never {
  process.exit(1);
}

export function unusable(): never {
  throw new GameFailure("DEMO_UNUSABLE", "invalid source");
}
