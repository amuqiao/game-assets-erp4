import type { StepState } from "../contract/enums.ts";

/** 引用真实步骤或子任务，状态与耗时由相应执行记录提供。 */
export type ExecutionTopologyNode =
  | { readonly id: string; readonly step_index: number }
  | { readonly id: string; readonly call_key: string };

export interface ExecutionTopology {
  readonly nodes: readonly ExecutionTopologyNode[];
  readonly edges: readonly { readonly source: string; readonly target: string }[];
}

export type RecordedOperation =
  | { readonly kind: "SUBMIT"; readonly call_key: string }
  | { readonly kind: "WAIT"; readonly call_keys: readonly string[] };

type RecordedStep = { readonly name: string; readonly state: StepState; readonly operation?: RecordedOperation };

/** 子任务操作按 DBOS 已持久化的结果解读，完成的引擎步骤本身不代表受理成功。 */
export function recordedOperation(name: string, output: unknown): RecordedOperation | undefined {
  if (typeof output !== "object" || output === null) return undefined;
  const value = output as { kind?: unknown; children?: unknown };
  if (name.startsWith("submit:") && name.length > "submit:".length && value.kind === "submitted")
    return { kind: "SUBMIT", call_key: name.slice("submit:".length) };
  if (
    name.startsWith("await:") &&
    value.kind === "done" &&
    typeof value.children === "object" &&
    value.children !== null &&
    !Array.isArray(value.children)
  )
    return { kind: "WAIT", call_keys: Object.keys(value.children) };
  return undefined;
}

/** 引擎步骤的展示名称集中在查询端，调用方不解析内部命名。 */
export function systemStepTitle(name: string): string | undefined {
  if (name === "start") return "开始";
  if (name === "succeed") return "登记成功";
  if (name === "fail") return "登记失败";
  if (name === "production.store") return "保存原件";
  if (name === "close") return "结束执行";
  if (name === "progress") return "更新进度";
  const execute = /^execute#(\d+)$/.exec(name);
  if (execute) return execute[1] === "1" ? "执行" : `执行（第 ${execute[1]} 次）`;
  if (name.startsWith("submit:")) {
    const key = name.slice("submit:".length);
    const entry = /^entry:(\d+)$/.exec(key);
    return `提交子 Job ${entry ? `第 ${Number(entry[1]) + 1} 条` : key}`;
  }
  if (name.startsWith("await:")) return "等待子 Job";
  return undefined;
}

/** 按已记录的步骤组织展示，只对明确的提交与等待建立子任务关系。 */
export function executionTopology(steps: readonly RecordedStep[]): ExecutionTopology {
  const nodes: ExecutionTopologyNode[] = [];
  const edges: { source: string; target: string }[] = [];
  const parents = new Map<string, Set<string>>();
  const submitted = new Map<string, string>();
  let frontier = new Set<string>();
  const add = (node: ExecutionTopologyNode, sources = frontier) => {
    nodes.push(node);
    parents.set(node.id, new Set(sources));
    for (const source of sources) edges.push({ source, target: node.id });
  };
  const join = (ids: readonly string[]) => {
    const next = new Set([...frontier, ...ids]);
    const seen = new Set<string>();
    const pending = ids.flatMap((id) => [...(parents.get(id) ?? [])]);
    while (pending.length > 0) {
      const id = pending.pop() as string;
      if (seen.has(id)) continue;
      seen.add(id);
      next.delete(id);
      pending.push(...(parents.get(id) ?? []));
    }
    return next;
  };
  steps.forEach((step, index) => {
    if (step.operation?.kind === "SUBMIT" && step.state === "SUCCEEDED") {
      const id = `child:${index}`;
      add({ id, call_key: step.operation.call_key });
      submitted.set(step.operation.call_key, id);
      return;
    }
    if (step.operation?.kind === "WAIT" && step.state === "SUCCEEDED") {
      const ids = step.operation.call_keys.map((key) => submitted.get(key));
      if (ids.every((id): id is string => id !== undefined)) {
        frontier = join(ids);
        return;
      }
    }
    // 未完成或无法确定的子任务操作保留原步骤，不猜测等待对象。
    if (
      !step.name.startsWith("submit:") &&
      !step.name.startsWith("await:") &&
      systemStepTitle(step.name) &&
      step.state === "SUCCEEDED"
    )
      return;
    const id = `step:${index}`;
    add({ id, step_index: index });
    frontier = new Set([id]);
  });
  return { nodes, edges };
}
