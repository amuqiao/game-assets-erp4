// The schedule condition (ADR-0017 §2): `ITEMS_STOCK_BELOW` asks the items service for the stock (R4). At a ring, a
// stock that cannot be told (unknown or deactivated product, PENDING items, a grade not in the ladder) is an error that
// pauses the schedule (CONDITION_ERROR), never a stock of 0. Creating or replacing refuses what can never hold
// (SCHEDULE_CONDITION_INVALID); PENDING items are a passing state and do not refuse a definition.
import { AppError, isAppError, type Tx } from "@erp4/platform";
import type { ConditionResult } from "../domain/ring.ts";
import type { SchedulesDeps } from "./deps.ts";
import type { StockCondition } from "./ports.ts";

const stockQuery = (condition: StockCondition) => ({
  product_id: condition.product_id,
  ...(condition.grade === undefined ? {} : { grade: condition.grade }),
});

/** A business error as a reason: its registered title and detail. */
export function reasonOf(deps: Pick<SchedulesDeps, "registry">, error: AppError): string {
  const title = deps.registry.errors.get(error.code)?.title ?? error.code;
  return error.detail === undefined ? title : `${title}（${error.detail}）`;
}

const describe = (condition: StockCondition) =>
  condition.grade === undefined
    ? `产品 ${condition.product_id}`
    : `产品 ${condition.product_id} 档位 ${condition.grade}`;

/** The condition at a ring; a business error of the items service is the condition's error. */
export async function evaluateCondition(
  tx: Tx,
  deps: Pick<SchedulesDeps, "items" | "registry">,
  gameId: string | null,
  condition: StockCondition,
): Promise<ConditionResult> {
  if (gameId === null) return { kind: "ERROR", detail: "平台级定时没有游戏，不能判定库存条件" };
  let stock: number;
  try {
    stock = await deps.items.countStock(tx, gameId, stockQuery(condition));
  } catch (error) {
    if (!isAppError(error)) throw error;
    return { kind: "ERROR", detail: `${describe(condition)}的库存无法判定：${reasonOf(deps, error)}` };
  }
  return stock < condition.threshold
    ? { kind: "MET" }
    : { kind: "NOT_MET", detail: `${describe(condition)}库存 ${stock}，不低于阈值 ${condition.threshold}` };
}

/** Creating or replacing: SCHEDULE_CONDITION_INVALID for a condition that can never be judged. */
export async function checkCondition(
  tx: Tx,
  deps: Pick<SchedulesDeps, "items" | "registry">,
  gameId: string,
  condition: StockCondition,
): Promise<void> {
  try {
    await deps.items.countStock(tx, gameId, stockQuery(condition));
  } catch (error) {
    if (!isAppError(error)) throw error;
    if (error.code === "GRADE_LADDER_PENDING") return;
    throw new AppError("SCHEDULE_CONDITION_INVALID", { detail: `${describe(condition)}：${reasonOf(deps, error)}` });
  }
}
