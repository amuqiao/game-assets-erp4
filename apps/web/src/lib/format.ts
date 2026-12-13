// Display formats (ADR-0035 §3): lists show relative time with the absolute time on hover; details show the local
// absolute time; durations read as 「1 分 12 秒」.

const ABSOLUTE = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const RELATIVE = new Intl.RelativeTimeFormat("zh-CN", { numeric: "auto" });

/** Local absolute time, e.g. `2026/11/29 14:03:05`. */
export const formatAbsolute = (iso: string): string => ABSOLUTE.format(new Date(iso));

const STEPS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ["second", 60],
  ["minute", 60],
  ["hour", 24],
  ["day", 30],
  ["month", 12],
  ["year", Number.POSITIVE_INFINITY],
];

/** Relative to `now`, e.g. 「3 分钟前」; under ten seconds reads 「刚刚」. */
export function formatRelative(iso: string, now: number): string {
  let value = (new Date(iso).getTime() - now) / 1000;
  if (Math.abs(value) < 10) return "刚刚";
  for (const [unit, size] of STEPS) {
    if (Math.abs(value) < size) return RELATIVE.format(Math.round(value), unit);
    value /= size;
  }
  throw new Error(`unreachable: ${iso}`);
}

const PARTS: readonly [string, number][] = [
  ["天", 86_400_000],
  ["小时", 3_600_000],
  ["分", 60_000],
  ["秒", 1000],
];

/** A duration in milliseconds as its two largest units, e.g. 「1 分 12 秒」; under a second reads 「N 毫秒」. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} 毫秒`;
  const parts: string[] = [];
  let rest = ms;
  for (const [unit, size] of PARTS) {
    const count = Math.floor(rest / size);
    rest -= count * size;
    if (count > 0 || parts.length > 0) parts.push(`${count} ${unit}`);
    if (parts.length === 2) break;
  }
  return parts.filter((part) => !part.startsWith("0 ")).join(" ");
}

/** A bound pair as one phrase: `1–20`, `≤ 40 字`, `≥ 0 克`; null when neither bound is set. */
export function formatRange(min: number | null | undefined, max: number | null | undefined, unit = ""): string | null {
  const suffix = unit === "" ? "" : ` ${unit}`;
  if (min != null && max != null) return `${min}–${max}${suffix}`;
  if (max != null) return `≤ ${max}${suffix}`;
  if (min != null) return `≥ ${min}${suffix}`;
  return null;
}

/** An id's short code: its last six characters (ADR-0034 §6). */
export const shortCode = (id: string): string => id.slice(-6);

/** Media types as people say them (ADR-0035 §4): 「JSON / 文本 / 图片」; anything else keeps its type. */
export function mediaTypeWord(mediaType: string): string {
  const base = (mediaType.split(";")[0] ?? "").trim().toLowerCase();
  if (base.startsWith("image/")) return "图片";
  if (base.startsWith("audio/")) return "音频";
  if (base === "application/json" || base.endsWith("+json")) return "JSON";
  if (base.startsWith("text/")) return "文本";
  return base;
}

const BYTE_UNITS = ["B", "KB", "MB", "GB"] as const;

/** A size in bytes, e.g. 「38 B」「1.2 MB」. */
export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${BYTE_UNITS[unit]}`;
}

const INTEGER = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });
const DECIMAL = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 4 });

/** A number with digit grouping; decimals keep at most four places (ADR-0035 §3). */
export const formatNumber = (value: number, decimal = false): string => (decimal ? DECIMAL : INTEGER).format(value);

/** A cost (`micros` per ISO 4217 currency, ADR-0019) as money, e.g. 「US$0.04」; several currencies joined by 「 + 」. */
export function formatCost(micros: Readonly<Record<string, number>>): string {
  const parts = Object.entries(micros).map(([currency, amount]) =>
    new Intl.NumberFormat("zh-CN", { style: "currency", currency, maximumFractionDigits: 6 }).format(amount / 1e6),
  );
  return parts.length === 0 ? "—" : parts.join(" + ");
}

/** The time between two instants (ISO strings) as a duration; null while it has not ended. */
export const formatElapsed = (from: string | null, to: string | null): string | null =>
  from === null || to === null ? null : formatDuration(Math.max(0, new Date(to).getTime() - new Date(from).getTime()));
