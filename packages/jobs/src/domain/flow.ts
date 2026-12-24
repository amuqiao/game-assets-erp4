// 流程快照属于本任务，不能由调用者或父任务的依据覆盖。
import { ProductionFlowSchema } from "@erp4/sdk";
import type { AnyJobType } from "../contract/define.ts";

export function freezeFlow(
  type: Pick<AnyJobType, "flow">,
  basis: Readonly<Record<string, unknown>> & { readonly fingerprint: string },
): Record<string, unknown> & { fingerprint: string } {
  const { flow: _inherited, ...own } = basis;
  return type.flow === undefined ? own : { ...own, flow: ProductionFlowSchema.parse(type.flow) };
}
