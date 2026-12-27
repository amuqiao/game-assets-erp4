// 挑选规则（B2-0006 §10，ADR-0027 §9–§10）：所有出画链路共用的选择器。两种规则，
// 升级为登记表 `pick_craft`；项只读评估器的测量结果（准入、损失、保真分），不再量。重复候选由 `pickArtworks` 先标出，
// 项只在「准入且不重复」的里挑。改规则即版本 +1。
//   profile    准入的里按画面损失小 → 保真分高（缺项排后）→ 序号小，取前 `count` 张。
//   admitted   准入的按序号取前 `count` 张（标定阶段用：画面区间还没有依据，按区间挑会把结构推向旧区间）。
import { defineRegistry, registryContract, z } from "@erp4/sdk";

export const PICK_CRAFT_KIND = "pick_craft";

const Candidate = z.strictObject({
  admitted: z.boolean(),
  /** 与本组前面某个候选网格相同。 */
  duplicate: z.boolean(),
  loss: z.number().min(0),
  fidelity: z.number().min(0).max(1).nullable(),
});
export type PickCandidateInput = z.output<typeof Candidate>;

export const PickCraftContract = registryContract({
  kind: PICK_CRAFT_KIND,
  input: z.strictObject({ candidates: z.array(Candidate).readonly(), count: z.int().min(1) }),
  /** 选中的候选序号，按挑选先后。 */
  output: z.strictObject({ picked: z.array(z.int().min(0)).readonly() }),
  invariants: (input, output) => {
    const problems: string[] = [];
    if (output.picked.length > input.count)
      problems.push(`picked ${output.picked.length} exceeds count ${input.count}`);
    if (new Set(output.picked).size !== output.picked.length) problems.push("picked repeats a candidate");
    for (const i of output.picked) {
      const c = input.candidates[i];
      if (c === undefined) problems.push(`picked ${i} is out of range`);
      else if (!c.admitted || c.duplicate) problems.push(`picked ${i} is not admitted or is a duplicate`);
    }
    const eligible = input.candidates.filter((c) => c.admitted && !c.duplicate).length;
    if (output.picked.length < Math.min(input.count, eligible)) problems.push("picked fewer than available");
    return problems;
  },
  examples: [
    {
      candidates: [
        { admitted: true, duplicate: false, loss: 0.4, fidelity: null },
        { admitted: false, duplicate: false, loss: 0, fidelity: null },
        { admitted: true, duplicate: true, loss: 0, fidelity: null },
        { admitted: true, duplicate: false, loss: 0.1, fidelity: 0.8 },
        { admitted: true, duplicate: false, loss: 0.1, fidelity: 0.9 },
      ],
      count: 2,
    },
    { candidates: [{ admitted: false, duplicate: false, loss: 0, fidelity: 1 }], count: 1 },
  ],
});

const eligible = (candidates: readonly PickCandidateInput[]) =>
  candidates.flatMap((c, i) => (c.admitted && !c.duplicate ? [i] : []));

/** 按损失排的一项：序号、损失、保真分（没有原图可比时缺项）。 */
interface LossRanked {
  readonly index: number;
  readonly loss: number;
  readonly fidelity: number | null;
}

/** 损失小 → 保真分高（缺项排后）→ 序号小。 */
const lossOrder = (a: LossRanked, b: LossRanked): number =>
  a.loss - b.loss || (b.fidelity ?? -1) - (a.fidelity ?? -1) || a.index - b.index;

const profile = PickCraftContract.define(
  { key: "profile", version: 1, title: "准入 → 损失小 → 保真分高（缺项排后）→ 序号小" },
  ({ candidates, count }) => {
    const ranked = (i: number) => ({ index: i, ...(candidates[i] as PickCandidateInput) });
    const order = eligible(candidates).sort((a, b) => lossOrder(ranked(a), ranked(b)));
    return { picked: order.slice(0, count) };
  },
);

const admitted = PickCraftContract.define(
  { key: "admitted", version: 1, title: "准入 → 序号小" },
  ({ candidates, count }) => ({ picked: eligible(candidates).slice(0, count) }),
);

export const PICK_CRAFTS = defineRegistry({
  title: "挑选规则",
  contract: PickCraftContract,
  entries: [profile, admitted],
});

/** 一个候选的评估结果 + 网格（判重用）。 */
export interface PickInput {
  readonly rows: readonly string[];
  readonly admitted: boolean;
  readonly loss: number;
  readonly fidelity: number | null;
}

export interface PickResult {
  /** 规则身份 `pick_craft/key@版本`。 */
  readonly rule: string;
  /** 选中的序号，按挑选先后；空即都不可选。 */
  readonly picked: readonly number[];
  /** 每个候选与本组前面哪个网格相同（序号），不重复为 null。 */
  readonly duplicateOf: readonly (number | null)[];
}

/** 选择器：标出重复候选后按规则 `craft` 挑 `count` 张。 */
export function pickArtworks(craft: string, candidates: readonly PickInput[], count: number): PickResult {
  const first = new Map<string, number>();
  const duplicateOf = candidates.map((c, i) => {
    const text = c.rows.join("\n");
    const twin = first.get(text);
    if (twin === undefined) first.set(text, i);
    return twin ?? null;
  });
  const entry = PICK_CRAFTS.get(craft);
  const { picked } = entry({
    candidates: candidates.map((c, i) => ({
      admitted: c.admitted,
      duplicate: duplicateOf[i] !== null,
      loss: c.loss,
      fidelity: c.fidelity,
    })),
    count,
  });
  return { rule: PICK_CRAFTS.ref(craft), picked, duplicateOf };
}
