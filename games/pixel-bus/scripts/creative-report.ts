// 只读对照。离线推演抽取和请求，指定库存件时展示已落库的真实策划及各画幅的下一步请求。
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "@erp4/sdk";
import { artDirection, promptBudget } from "../src/server/art/chains/pixel-openai/direction.ts";
import { ART_SIZES } from "../src/server/art/sizes.ts";
import { conceptRequest, DIRECTIONS, drawIngredients, type Ingredients, STRATEGIES } from "../src/server/card/index.ts";
import { CATEGORY_TITLES, VOCABULARY } from "../src/server/card/vocabulary.ts";
import { decodeCreativeCard } from "../src/server/products/creative-card.ts";
import { itemContent } from "./api.ts";

const { values } = parseArgs({
  options: {
    out: { type: "string" },
    seed: { type: "string", default: "0" },
    count: { type: "string", default: "12" },
    item: { type: "string", multiple: true },
  },
});
if (!values.out) throw Error("usage: creative:report --out index.html [--seed 0] [--count 12] [--item ID ...]");
const seed = z.coerce.number().int().min(0).max(4294967295).parse(values.seed);
const count = z.coerce
  .number()
  .int()
  .positive()
  .max(Math.min(100, 4294967296 - seed))
  .parse(values.count);
const esc = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const detail = (title: string, obj: unknown) =>
  `<details><summary>${esc(title)}</summary><pre>${esc(JSON.stringify(obj, null, 2))}</pre></details>`;
const terms = (i: Ingredients, word: string) => {
  const origin = i.origins.find((t) => t.name === word);
  return esc(origin?.zh ? origin.zh + " · " + word : word);
};
const strategies = Object.keys(STRATEGIES) as (keyof typeof STRATEGIES)[];
const previews = Array.from({ length: count }, (_, index) => {
  const row = strategies.map((strategy) => drawIngredients(seed + index, { strategy }));
  const first = row[0];
  if (!first?.origins[0] || !row.every((x) => x.subject === first.subject)) throw Error("Subject drift");
  const category = first.origins[0].category as keyof typeof CATEGORY_TITLES;
  return `<tr><th>${terms(first, first.subject)}<small>${CATEGORY_TITLES[category]} · 种子 ${first.seed}</small>${detail("词条来源", first.origins)}</th>${row
    .map((i) => {
      const note = i.direction
        ? DIRECTIONS[i.direction]
        : i.inspirations.length
          ? i.inspirations.map((w) => terms(i, w)).join(" ＋ ")
          : "只给主体";
      return `<td>${note}${detail("策划请求", { ingredients: i, messages: conceptRequest(i).messages })}</td>`;
    })
    .join("")}</tr>`;
}).join("");
const cards = [];
for (const raw of values.item ?? []) {
  const id = z.uuid().parse(raw);
  const card = decodeCreativeCard(await itemContent(id));
  const i = card.ingredients;
  cards.push(
    `<article><small>${card.model === "fake-schema" ? "模拟供应商 · 仅验证合同 · " : ""}${esc(card.model)} · ${id}</small><h2>${esc(card.concept.title)} · ${esc(i.subject)}</h2><p>${esc(card.concept.summary_zh)}</p>${detail("创意原件", card)}${ART_SIZES.map((size) => detail(size.title + " 整图设计请求", artDirection(size, "whole", card, promptBudget("whole", size, i.seed)).messages)).join("")}</article>`,
  );
}
const html = `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>创意卡 · 原料与策划对照</title><style>
body{margin:4vw auto;width:min(1180px,94%);background:#f4f6fa;color:#182438;font:15px/1.65 system-ui}h1{font-size:26px}small{display:block;color:#61738b;font-size:13px;font-weight:400}article,table{background:white;border-radius:12px}article{padding:20px;margin:18px 0}section{overflow:auto}table{width:100%;border-spacing:0;table-layout:fixed;min-width:720px}th,td{vertical-align:top;text-align:left;padding:15px;border-bottom:1px solid #e6ebf2;overflow-wrap:anywhere}thead th{background:#173f63;color:white}summary{cursor:pointer;color:#1265ac;margin:5px 0;font-weight:500}pre{font:13px/1.6 monospace;white-space:pre-wrap;max-height:360px;overflow:auto;background:#f1f5fa;padding:10px}
</style><h1>创意卡 · 原料与策划对照</h1>${cards.join("")}<p>离线预览 · ${VOCABULARY.length} 条词汇 · ${count} 个种子 · ${count * 3} 份策划输入</p><p>每行共用一个主体。展开查看原料和提示词。下表未调用模型，不能据此判断成图质量。</p><section><table><thead><tr><th>主体</th>${strategies.map((x) => "<th>" + STRATEGIES[x] + "</th>").join("")}</tr></thead><tbody>${previews}</tbody></table></section></html>`;
const file = resolve(values.out);
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, html);
console.log(file);
