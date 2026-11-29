// A thread-pool task for the compute tests: reverses the bytes it received and moves the new buffer back (`move`
// takes a transferable value itself: an ArrayBuffer or a typed array, not an object holding one).
import { move } from "piscina";

export function reverse(input: { readonly bytes: ArrayBuffer }) {
  return move(Uint8Array.from(new Uint8Array(input.bytes)).reverse()) as unknown;
}
