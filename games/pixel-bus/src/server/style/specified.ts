// 指定参考（ERP4 ADR-0042 §6，M11 阶段 2a++）：生成类 Job 除画风外，可以再带 1–2 件指定的图作参考（如先定整车，再拿
// 整车派生车身与车门）。它们绑在来源角色 `derived_from_*`（声明为 `reference`）上：平台受理时授予生图、记成新件的来源；
// 游戏按角色顺序读出，排在画风参考之前交给 `images.generate`，各任务的提示词说明参考用途。
import { type InputItem, itemRef, type ReportBlock, z } from "@erp4/sdk";

/** 一次最多几件指定参考（各角色合计）。 */
export const SPECIFIED_MAX = 2;

export interface SpecifiedRole {
  /** 来源角色，也是参数名，如 `derived_from_reference`。 */
  readonly role: string;
  readonly product: string;
  readonly title: string;
}

export const REFERENCE_ROLE: SpecifiedRole = {
  role: "derived_from_reference",
  product: "reference_image",
  title: "派生自参考图",
};
export const SKIN_ROLE: SpecifiedRole = { role: "derived_from_skin", product: "skin_image", title: "派生自游戏美术图" };
export const SKIN_SPECIFIED: readonly SpecifiedRole[] = [REFERENCE_ROLE, SKIN_ROLE];
export const UI_ROLE: SpecifiedRole = { role: "derived_from_ui", product: "ui_image", title: "派生自界面图" };

/** 各角色一个可选的件数组参数。 */
export function specifiedParams(roles: readonly SpecifiedRole[], description?: string) {
  return Object.fromEntries(
    roles.map((r) => [
      r.role,
      z
        .array(itemRef(r.product))
        .min(1)
        .max(SPECIFIED_MAX)
        .optional()
        .meta({
          title: r.title,
          description: `${description ?? "指定参考：照着它派生（形状、比例、颜色与视角）"}，排在画风参考之前；各角色合计至多 ${SPECIFIED_MAX} 件`,
        }),
    ]),
  );
}

/** 各角色合计不超过上限，同一件不重复。 */
export function specifiedProblems(
  params: Readonly<Record<string, unknown>>,
  roles: readonly SpecifiedRole[],
): { path: string; message: string }[] {
  const ids = roles.flatMap((r) => (Array.isArray(params[r.role]) ? (params[r.role] as string[]) : []));
  const problems: { path: string; message: string }[] = [];
  if (ids.length > SPECIFIED_MAX)
    problems.push({ path: roles[0]?.role ?? "", message: `指定参考合计 ${ids.length} 件，至多 ${SPECIFIED_MAX} 件` });
  if (new Set(ids).size !== ids.length) problems.push({ path: roles[0]?.role ?? "", message: "指定参考有重复" });
  return problems;
}

interface ReadContext {
  readInput(role: string, index?: number): Promise<InputItem>;
  fail(code: string, message: string): never;
}

/** 按角色顺序读出指定参考；分层的皮肤图不能作参考（模型会看到按行叠放的几层）。 */
export async function readSpecified(
  ctx: ReadContext,
  params: Readonly<Record<string, unknown>>,
  roles: readonly SpecifiedRole[],
): Promise<InputItem[]> {
  const items: InputItem[] = [];
  for (const r of roles) {
    const ids = Array.isArray(params[r.role]) ? (params[r.role] as string[]) : [];
    for (let i = 0; i < ids.length; i += 1) items.push(await ctx.readInput(r.role, i));
  }
  const layered = items.filter((item) => Array.isArray(item.attributes.layers));
  if (layered.length > 0)
    ctx.fail(
      "PIXEL_BUS_REFERENCE_UNUSABLE",
      `分层的游戏美术图不能作指定参考：${layered.map((i) => i.item_id).join("、")}；改用未分层的整图（如参考图）`,
    );
  return items;
}

/** 提示词里说明前几张参考的作用（没有指定参考时为空）。 */
export function specifiedPrompt(count: number): string {
  if (count === 0) return "";
  const which = count === 1 ? "The first reference image shows" : `The first ${count} reference images show`;
  return `${which} the exact subject to derive from: keep its shape, proportions, colors, viewpoint and scale; any further references set the art style only.`;
}

/** 按实际送图顺序合并相同内容。多件共用一张图时，报告保留每个件号和用途。 */
export function referencePlan(specified: readonly InputItem[], style: readonly InputItem[]) {
  const groups = new Map<string, { uses: Set<string>; items: Map<string, string> }>();
  function add(item: InputItem, use: string) {
    const group = groups.get(item.sha256) ?? { uses: new Set<string>(), items: new Map<string, string>() };
    group.uses.add(use);
    group.items.set(item.item_id, String(item.attributes.name ?? item.attributes.target_slot ?? item.product));
    groups.set(item.sha256, group);
  }
  for (const item of specified) add(item, "指定参考（派生自）");
  const specifiedCount = groups.size;
  for (const item of style) add(item, "画风参考");
  const images = Array.from(groups, ([sha256, { uses, items }]) => ({
    sha256,
    use: [...uses].join("、"),
    name: [...items.values()].join("、"),
    item: [...items.keys()].join("、"),
  }));
  return { specifiedCount, images };
}

export type ReferencePlan = ReturnType<typeof referencePlan>;

/** 报告里的派生关系（指定参考在前，画风参考在后）。 */
export function referencesTable({ images }: ReferencePlan): ReportBlock[] {
  if (images.length === 0) return [];
  return [
    {
      kind: "TABLE",
      title: "交给模型的参考",
      columns: [
        { key: "order", label: "顺序" },
        { key: "use", label: "作用" },
        { key: "name", label: "名称" },
        { key: "item", label: "件" },
        { key: "sha256", label: "摘要" },
      ],
      rows: images.map(({ sha256, ...row }, i) => ({
        order: i + 1,
        ...row,
        sha256: sha256.slice(0, 12),
      })),
    },
  ];
}
