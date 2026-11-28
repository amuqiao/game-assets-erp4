// Database errors worth retrying inside a platform step (ADR-0015 §5: step-level retry only for transient errors).

const TRANSIENT_SQLSTATES = new Set(["40001", "40P01", "57P01", "57P02", "57P03", "53300"]);

export function isTransientDatabaseError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code !== "string") return false;
  // Class 08: connection exceptions.
  return code.startsWith("08") || TRANSIENT_SQLSTATES.has(code) || code === "ECONNRESET" || code === "ECONNREFUSED";
}
