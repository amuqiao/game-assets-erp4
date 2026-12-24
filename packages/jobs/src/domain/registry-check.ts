// Engine assembly checks (ADR-0013 §4, ADR-0015 §3): every problem of the type and queue registry, reported at once.

import { checkFlowNodes } from "@erp4/sdk";
import { z } from "zod";
import type { AnyJobType, QueueDeclaration } from "../contract/define.ts";
import {
  COMPUTE_ORCHESTRATION_QUEUE_NAME,
  COMPUTE_QUEUE_NAME,
  isLimitedQueue,
  isPartitionedQueue,
  writesFiles,
} from "../contract/define.ts";

export const JOB_TYPE_NAME = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

const positiveInteger = (n: number) => Number.isInteger(n) && n > 0;

/** The types reachable from `type` through `childTypes` (not including itself unless it recurses). */
export function descendantTypes(type: AnyJobType, byName: ReadonlyMap<string, AnyJobType>): Set<string> {
  const seen = new Set<string>();
  const stack = type.execution === "ORCHESTRATED" ? [...type.childTypes] : [];
  while (stack.length > 0) {
    const name = stack.pop() as string;
    if (seen.has(name)) continue;
    seen.add(name);
    const child = byName.get(name);
    if (child?.execution === "ORCHESTRATED") stack.push(...child.childTypes);
  }
  return seen;
}

export function registryProblems(
  types: readonly AnyJobType[],
  queues: readonly QueueDeclaration[],
  isRegisteredError: (code: string) => boolean,
): string[] {
  const problems: string[] = [];
  const queueByName = new Map<string, QueueDeclaration>();
  for (const queue of queues) {
    if (queueByName.has(queue.name)) problems.push(`queue ${queue.name} is declared twice`);
    queueByName.set(queue.name, queue);
    for (const field of ["globalConcurrency", "workerConcurrency", "partitionConcurrency"] as const) {
      const value = queue[field];
      if (value !== undefined && !positiveInteger(value))
        problems.push(`queue ${queue.name}: ${field} must be a positive integer`);
    }
  }
  const byName = new Map<string, AnyJobType>();
  for (const type of types) {
    if (byName.has(type.type)) problems.push(`job type ${type.type} is registered twice`);
    byName.set(type.type, type);
  }
  for (const type of types) {
    const at = `job type ${type.type}`;
    if (!JOB_TYPE_NAME.test(type.type)) problems.push(`${at}: name must be <namespace>.<name> in lower snake_case`);
    const queue = queueByName.get(type.queue);
    if (queue === undefined) problems.push(`${at}: queue ${type.queue} is not declared`);
    else if (isPartitionedQueue(queue) && type.partitionKey === undefined)
      problems.push(`${at}: queue ${queue.name} is partitioned, so the type needs a partitionKey function`);
    if (type.timeout_ms !== undefined && !positiveInteger(type.timeout_ms))
      problems.push(`${at}: timeout_ms must be a positive integer`);
    for (const code of type.errors)
      if (!isRegisteredError(code)) problems.push(`${at}: error code ${code} is not registered`);
    // Step titles (ADR-0027): one title per key, none empty.
    const stepKeys = (type.steps ?? []).map((s) => s.key);
    for (const key of new Set(stepKeys.filter((k, i) => stepKeys.indexOf(k) !== i)))
      problems.push(`${at}: step ${key} has more than one title`);
    for (const step of type.steps ?? [])
      if (step.key.trim() === "" || step.title.trim() === "")
        problems.push(`${at}: step titles need a key and a title`);
    if (type.flow !== undefined) {
      try {
        checkFlowNodes(type.flow, {
          type: type.type,
          execution: type.execution,
          steps: type.steps,
          child_types: type.execution === "ORCHESTRATED" ? type.childTypes : [],
        });
      } catch (error) {
        problems.push(`${at}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    // The shell adds `files[]` next to a file-writing type's own fields (ADR-0014 §6).
    if (writesFiles(type) && !(type.result instanceof z.ZodObject && !("files" in type.result.shape)))
      problems.push(`${at}: a file-writing type's result must be an object schema without a files key`);
    if (type.execution === "LEAF") {
      // 重计算编排的队列只收编排：叶子在这里会占掉编排的名额，让编排排队（ADR-0015 §3，M7）。
      if (type.queue === COMPUTE_ORCHESTRATION_QUEUE_NAME)
        problems.push(`${at}: queue ${COMPUTE_ORCHESTRATION_QUEUE_NAME} is for orchestrated types only`);
      const retry = type.retry;
      if (retry !== undefined) {
        if (!positiveInteger(retry.max)) problems.push(`${at}: retry.max must be a positive integer`);
        if (!positiveInteger(retry.backoff_ms)) problems.push(`${at}: retry.backoff_ms must be a positive integer`);
        if (retry.on.length === 0) problems.push(`${at}: retry.on lists no error code`);
        for (const code of retry.on)
          if (!type.errors.includes(code)) problems.push(`${at}: retry.on code ${code} is not in its errors`);
      }
    } else {
      if ("retry" in type && type.retry !== undefined)
        problems.push(`${at}: automatic retry is only for leaf types (ADR-0015 §5)`);
      for (const child of type.childTypes)
        if (!byName.has(child)) problems.push(`${at}: child type ${child} is not registered`);
      // CPU 队列只放叶子：编排等待子 Job 时一直占着名额，会让线程空等（ADR-0015 §3，agent 裁决，B2）。
      if (type.queue === COMPUTE_QUEUE_NAME)
        problems.push(
          `${at}: queue ${COMPUTE_QUEUE_NAME} is for leaf types only; orchestration waits would hold its slots`,
        );
      // Dead-lock rule: a waiting orchestration holds its queue slot, so no descendant may need a slot of the same
      // limited queue.
      if (queue !== undefined && isLimitedQueue(queue)) {
        const clash = [...descendantTypes(type, byName)]
          .filter((name) => byName.get(name)?.queue === queue.name)
          .sort();
        if (clash.length > 0)
          problems.push(
            `${at}: queue ${queue.name} has limits and is also used by its descendants ${clash.join(", ")}; ` +
              "put orchestration on an unlimited queue (ADR-0015 §3)",
          );
      }
    }
  }
  return problems;
}

export class JobRegistryError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`Invalid Job registry (${problems.length}):\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "JobRegistryError";
    this.problems = problems;
  }
}
