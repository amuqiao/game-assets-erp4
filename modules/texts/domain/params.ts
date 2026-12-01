// Whether a request's optional knobs fit the model it will run on (ADR-0019 §9, §11): checked at admission against the
// frozen model, so a caller never believes a setting took effect that the provider would reject or ignore.
import type { ReasoningEffort, TextModelEntry } from "./models.ts";

export interface Knobs {
  readonly reasoning_effort?: ReasoningEffort | undefined;
  readonly temperature?: number | undefined;
  readonly top_p?: number | undefined;
}

/** The problems (Chinese, one sentence each); empty when the knobs fit. */
export function knobProblems(model: TextModelEntry, knobs: Knobs): string[] {
  const problems: string[] = [];
  const effort = knobs.reasoning_effort;
  if (effort !== undefined && !model.efforts.includes(effort))
    problems.push(
      model.efforts.length === 0
        ? `${model.id} 不接受 reasoning_effort（首版只允许不传）`
        : `${model.id} 的 reasoning_effort 只能是 ${model.efforts.join(" / ")}，不能是 ${effort}`,
    );
  const sampling = (["temperature", "top_p"] as const).filter((name) => knobs[name] !== undefined);
  if (sampling.length > 0 && model.sampling !== "ANY") {
    const used = effort ?? model.defaultEffort;
    if (used === null || !model.sampling.includes(used))
      problems.push(
        model.sampling.length === 0
          ? `${model.id} 不接受 ${sampling.join("、")}`
          : `${model.id} 只在 reasoning_effort 为 ${model.sampling.join(" / ")} 时接受 ${sampling.join("、")}（本次为 ${used ?? "未指定"}）`,
      );
  }
  return problems;
}
