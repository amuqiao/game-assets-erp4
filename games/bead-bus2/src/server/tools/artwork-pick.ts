// 工具「挑选画作」（ADR-0027 §8，B2-0006 §10）：选择器 `pickArtworks` 的对外入口——给一组候选的评估结果（`artwork_evaluate`
// 的 admitted、picture.loss、picture.values.fidelity）与网格，按挑选规则挑出 `count` 张。只读评估结果，不再量；与本组
// 前面某个网格相同的跳过。只是一层声明，链路直接调函数，不调本工具。
import { defineTool, z } from "@erp4/sdk";
import { PICK_CRAFTS, pickArtworks } from "../art/pick-craft.ts";
import { Rows } from "./picture-readings.ts";

export const artworkPickTool = defineTool({
  name: "artwork_pick",
  title: "挑选画作",
  description: [
    "所有出画链路共用的选择器：给若干候选的评估结果与网格，按挑选规则 pick_craft 挑出 count 张，返回选中的序号（按挑选先后）。纯计算、确定。",
    `pick_craft：${PICK_CRAFTS.entries.map((e) => `${e.key}（${e.title}）`).join("；")}。`,
    "duplicate_of：每个候选与本组前面哪个网格相同（序号），不重复为 null；重复的不会被选。可选的不足 count 张时照数交出，都不可选时 picked 为空。",
  ].join("\n"),
  input: z.strictObject({
    candidates: z
      .array(
        z.strictObject({
          rows: Rows,
          admitted: z.boolean().meta({ description: "准入是否通过（artwork_evaluate 的 admitted）" }),
          loss: z.number().min(0).meta({ description: "画面损失（artwork_evaluate 的 picture.loss）" }),
          fidelity: z.number().min(0).max(1).nullable().meta({ description: "保真分；缺项为 null" }),
        }),
      )
      .min(1),
    count: z.int().min(1).meta({ description: "挑几张" }),
    pick_craft: z.enum(PICK_CRAFTS.keys as [string, ...string[]]).meta({ description: "挑选规则" }),
  }),
  output: z.strictObject({
    rule: z.string(),
    picked: z.array(z.int()),
    duplicate_of: z.array(z.int().nullable()),
  }),
  run: ({ candidates, count, pick_craft }) => {
    const result = pickArtworks(pick_craft, candidates, count);
    return { rule: result.rule, picked: [...result.picked], duplicate_of: [...result.duplicateOf] };
  },
  examples: [
    {
      candidates: [
        { rows: ["ab", "ba"], admitted: true, loss: 0.3, fidelity: null },
        { rows: ["ab", "ba"], admitted: true, loss: 0.3, fidelity: null },
        { rows: ["aa", "bb"], admitted: true, loss: 0.1, fidelity: null },
      ],
      count: 2,
      pick_craft: "profile",
    },
  ],
});
