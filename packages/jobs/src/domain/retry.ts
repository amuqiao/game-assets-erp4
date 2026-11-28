// Engine-level automatic retry decision (ADR-0015 §5). The loop count comes only from checkpointed results, so a
// replay takes the same decisions.
import type { RetryPolicy } from "../contract/define.ts";
import type { StoredError } from "./failure.ts";
import { costKnown } from "./failure.ts";

export type RetryDecision = { readonly retry: true; readonly delayMs: number } | { readonly retry: false };

/**
 * Whether execution number `executed` (1-based) that failed with `error` is retried. Only codes in `on`, only while
 * the failure is retryable, the spending known and retries remain.
 */
export function autoRetry(
  policy: RetryPolicy | undefined,
  executed: number,
  error: StoredError,
  retryable: boolean,
): RetryDecision {
  if (policy === undefined || !retryable || !costKnown(error)) return { retry: false };
  if (!policy.on.includes(error.code) || executed > policy.max) return { retry: false };
  return { retry: true, delayMs: policy.backoff_ms * 2 ** (executed - 1) };
}
