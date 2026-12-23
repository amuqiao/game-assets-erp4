// 一次命令共用一条可释放的截止信号。fetch 持有同一 signal，响应头返回后读体也受约束。
import { UsageError } from "./cli-types.ts";

export function timeoutSeconds(value: string | undefined, fallback: number): number {
  const seconds = value === undefined ? fallback : Number(value);
  if (value?.trim() === "" || !Number.isFinite(seconds) || seconds <= 0 || seconds * 1000 > 2_147_483_647)
    throw new UsageError(`--timeout 须是可计时的正数（秒），收到「${value}」`);
  return seconds;
}

export function deadline(seconds: number) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException("Deadline exceeded", "TimeoutError")),
    seconds * 1000,
  );
  timer.unref();
  return { signal: controller.signal, dispose: () => clearTimeout(timer) };
}
