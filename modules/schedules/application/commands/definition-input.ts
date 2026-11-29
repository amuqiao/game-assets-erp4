// The body of S3 / S6 as the domain reads it, and the checks both run (ADR-0017 §2, §4): the rule
// (SCHEDULE_RULE_INVALID), the Job definition (SCHEDULE_JOB_TYPE_NOT_SCHEDULABLE, VALIDATION_FAILED under `/job`) and
// the condition (SCHEDULE_CONDITION_INVALID). `validate_only` runs exactly these and writes nothing.
import { AppError, type Tx } from "@erp4/platform";
import type { z } from "zod";
import type { ScheduleInput } from "../../contract/schemas.ts";
import { type RuleValue, ruleProblem } from "../../domain/rule.ts";
import { checkCondition } from "../condition.ts";
import { definitionError, definitionIssue } from "../definition.ts";
import type { SchedulesDeps } from "../deps.ts";
import type { JobDefinition, StockCondition } from "../ports.ts";

export type ScheduleInputBody = z.output<typeof ScheduleInput>;

export interface Definition {
  readonly name: string;
  readonly rule: RuleValue;
  readonly job: JobDefinition;
  readonly condition: StockCondition | null;
}

export function definitionOf(body: ScheduleInputBody): Definition {
  return {
    name: body.name,
    rule:
      body.rule.kind === "ONCE"
        ? { kind: "ONCE", at: new Date(body.rule.at) }
        : { kind: "RECURRING", cron: body.rule.cron, timezone: body.rule.timezone },
    job: { type: body.job.type, params: body.job.params },
    condition:
      body.condition === undefined
        ? null
        : {
            kind: body.condition.kind,
            product_id: body.condition.product_id,
            ...(body.condition.grade === undefined ? {} : { grade: body.condition.grade }),
            threshold: body.condition.threshold,
          },
  };
}

/** The checks of a user schedule's definition at `now`, in the order the endpoint reports them. */
export async function checkDefinitionInput(
  tx: Tx,
  deps: Pick<SchedulesDeps, "jobs" | "items" | "registry">,
  gameId: string,
  definition: Definition,
  now: Date,
): Promise<void> {
  const problem = ruleProblem(definition.rule, now);
  if (problem !== null) throw new AppError("SCHEDULE_RULE_INVALID", { detail: problem });
  const issue = definitionIssue(deps, "USER", gameId, definition.job);
  if (issue !== null) throw definitionError(issue);
  if (definition.condition !== null) await checkCondition(tx, deps, gameId, definition.condition);
}
