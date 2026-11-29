// Page-level error reporting, kept apart from boot.ts so entries that draw without Phaser do not pull it in.
import type { Host } from "./host.ts";
import { describeError, showError } from "./page.ts";

/** Anything not caught (a scene throwing inside Phaser's loop, a rejected promise) is reported like a load error. */
export function reportFailures(host: Host, target: Window): void {
  const report = (error: unknown): void => {
    host.fail(error);
    showError(describeError(error));
  };
  target.addEventListener("error", (event) => report(event.error ?? new Error(event.message)));
  target.addEventListener("unhandledrejection", (event) => report(event.reason));
}
