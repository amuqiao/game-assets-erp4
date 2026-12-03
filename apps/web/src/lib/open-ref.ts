// 抽屉对象的网址写法（ADR-0034 §4）：各页 `open` 参数共用一个校验。
const UUID = "[0-9a-f-]{36}";

/**
 * 页面 `open` 参数的合法取值：给定种类的 `<kind>:<uuid>`，加上件的报告 `report:<uuid>` / `report:<uuid>@<n>`（n 从 1
 * 数；ADR-0034 §4）——凡能打开件详情的页都能从它推入报告详情。
 */
export const openRefPattern = (...kinds: readonly string[]): RegExp =>
  new RegExp(`^(?:(?:${kinds.join("|")}):${UUID}|report:${UUID}(?:@[1-9][0-9]?)?)$`);

const REPORT_ID = new RegExp(`^${UUID}(?:@[1-9][0-9]?)?$`);

/** 报告对象的 id：`<件 id>` 或 `<件 id>@<n>`（n 从 1 数，定位到第 n 步）。 */
export function parseReportId(id: string): { readonly itemId: string; readonly step: number | undefined } {
  if (!REPORT_ID.test(id)) throw new Error(`not a report id: ${id}`);
  const [itemId = "", step] = id.split("@");
  return { itemId, step: step === undefined ? undefined : Number(step) };
}

export const reportRef = (itemId: string, step?: number): string =>
  `report:${itemId}${step === undefined ? "" : `@${step}`}`;
