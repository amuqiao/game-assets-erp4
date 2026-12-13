// `erp4 products …`：产品生命周期（ADR-0043）。plan 看变更计划（G12），apply 确认一条并等它执行完（G13），
// recheck 把产品作为「影响旧件」条目加入计划（G14）。业务全在 api；这里只取摘要、带上确认、等 Job。
import type { components } from "@erp4/api-types";
import { apiUrl, type Call, type Command, flag, list, text, UsageError } from "./cli-types.ts";
import { request } from "./http.ts";
import { parseTimeout, summarize, waitTerminal } from "./job-wait.ts";

type Plan = components["schemas"]["ProductPlan"];
type Entry = Plan["entries"][number];
type Job = components["schemas"]["Job"];

const KIND_TITLE: Record<Entry["kind"], string> = { IMPACT: "影响旧件", RENAME: "改名", DELETE: "删除产品" };

const gameUrl = (call: Call, game: string) => `${apiUrl(call.io.env)}/api/games/${encodeURIComponent(game)}`;

const short = (value: unknown): string => {
  const json = JSON.stringify(value ?? null);
  return json.length > 60 ? `${json.slice(0, 57)}...` : json;
};

/** 一条计划条目的人读行：类别、影响件数、差异。 */
export function describeEntry(entry: Entry): string[] {
  const head = entry.renamed_to === null ? entry.product_id : `${entry.product_id} → ${entry.renamed_to}`;
  const impact =
    entry.impact === null
      ? "件数未点"
      : `${entry.impact.items} 件，其中 ${entry.impact.noncompliant} 件按属性与媒体判不合规`;
  const lines = [
    `${KIND_TITLE[entry.kind]} ${head}${entry.recheck ? "（按新代码重校）" : ""}：${impact}${entry.job_id === null ? "" : `；Job ${entry.job_id} 确认中`}`,
  ];
  for (const change of entry.changes)
    lines.push(`  ${change.category} ${change.path}：${short(change.before)} → ${short(change.after)}`);
  for (const sample of entry.impact?.samples ?? [])
    lines.push(`  不合规 ${sample.item_id}：${sample.codes.join("、")}`);
  return lines;
}

async function gamesOf(call: Call): Promise<string[] | undefined> {
  const game = text(call, "game");
  if (game !== undefined) return [game];
  const page = (await request(call.io, "GET", `${apiUrl(call.io.env)}/api/games?page_size=100`)) as
    | { items: { id: string }[] }
    | undefined;
  return page?.items.map((g) => g.id);
}

export const productsPlanCommand: Command = {
  name: "products plan",
  usage: "products plan [--game 游戏] [--json]",
  summary: "产品变更计划：待确认的影响旧件、改名与删除（不传游戏则列全部游戏）",
  options: { game: { type: "string" }, json: { type: "boolean" } },
  async run(call: Call) {
    if (call.positionals.length > 0) throw new UsageError("用法：erp4 products plan [--game 游戏] [--json]");
    const games = await gamesOf(call);
    if (games === undefined) return 1;
    const plans: Record<string, Plan> = {};
    for (const game of games) {
      const plan = (await request(call.io, "GET", `${gameUrl(call, game)}/product-plan`)) as Plan | undefined;
      if (plan === undefined) return 1;
      plans[game] = plan;
    }
    if (flag(call, "json")) call.io.out(JSON.stringify(plans));
    else
      for (const [game, plan] of Object.entries(plans)) {
        call.io.out(
          plan.entries.length === 0 ? `${game}：没有待确认的变更` : `${game}：${plan.entries.length} 条待确认`,
        );
        for (const entry of plan.entries) for (const line of describeEntry(entry)) call.io.out(`  ${line}`);
      }
    return 0;
  },
};

const APPLY_USAGE =
  "用法：erp4 products apply --game 游戏 --product 产品 --confirm 产品 [--backfill 属性=值]... [--backfill-file 属性=@映射.json]... [--timeout 秒] [--json]";

/** `属性=值`：值先按 JSON 读（数字、布尔、列表），不是 JSON 就是字符串。 */
export function parseBackfill(pairs: readonly string[]): Record<string, unknown> | undefined {
  if (pairs.length === 0) return undefined;
  const values: Record<string, unknown> = {};
  for (const pair of pairs) {
    const at = pair.indexOf("=");
    if (at <= 0) throw new UsageError(`--backfill 须是 属性=值，收到「${pair}」`);
    const raw = pair.slice(at + 1);
    try {
      values[pair.slice(0, at)] = JSON.parse(raw);
    } catch {
      values[pair.slice(0, at)] = raw;
    }
  }
  return values;
}

/** `--backfill` 的单值与 `--backfill-file` 的按件映射合在一起；同一属性不能两种都给。 */
async function backfillOf(call: Call): Promise<Record<string, unknown> | undefined> {
  const values = parseBackfill(list(call, "backfill")) ?? {};
  for (const pair of list(call, "backfill-file")) {
    const at = pair.indexOf("=@");
    if (at <= 0) throw new UsageError(`--backfill-file 须是 属性=@文件，收到「${pair}」`);
    const name = pair.slice(0, at);
    if (Object.hasOwn(values, name)) throw new UsageError(`属性 ${name} 的回填不能既给单值又给映射`);
    const content = await call.io.readFile(pair.slice(at + 2));
    try {
      values[name] = JSON.parse(content);
    } catch {
      throw new UsageError(`${pair.slice(at + 2)} 不是合法 JSON`);
    }
  }
  return Object.keys(values).length === 0 ? undefined : values;
}

export const productsApplyCommand: Command = {
  name: "products apply",
  usage:
    "products apply --game 游戏 --product 产品 --confirm 产品 [--backfill 属性=值]... [--backfill-file 属性=@映射.json]... [--timeout 秒] [--json]",
  summary: "确认计划里该产品的一条变更并等它执行完：不合规的件进回收站，改名与删除迁移或清理全部引用",
  details: [
    "--confirm 再输入一遍产品 id（改名时是旧 id）；缺它时不发请求，退出 2",
    '--backfill 给新增必填 GIVEN 属性回填一个值（全部缺值件同一值），可重复；--backfill-file 属性=@映射.json 按件回填（{ "<件 id>": 值 }，须覆盖全部缺值件）；MEASURED 属性由平台从原件量出，不接受回填',
    "有未结束的 Job、被别的产品的件派生或在已发布的册里时 api 回 409 并列出持有者，先处理再确认",
  ],
  options: {
    game: { type: "string" },
    product: { type: "string" },
    confirm: { type: "string" },
    backfill: { type: "string", multiple: true },
    "backfill-file": { type: "string", multiple: true },
    timeout: { type: "string" },
    json: { type: "boolean" },
  },
  async run(call: Call) {
    if (call.positionals.length > 0) throw new UsageError(APPLY_USAGE);
    const game = text(call, "game");
    const product = text(call, "product");
    const confirm = text(call, "confirm");
    if (game === undefined || product === undefined) throw new UsageError(APPLY_USAGE);
    if (confirm !== product)
      throw new UsageError(`确认会改动或删除数据，不可撤销：请用 --confirm ${product} 再输入一遍产品 id`);
    const seconds = parseTimeout(text(call, "timeout"));
    const backfill = await backfillOf(call);
    const { io } = call;
    const base = gameUrl(call, game);
    const plan = (await request(io, "GET", `${base}/product-plan`)) as Plan | undefined;
    if (plan === undefined) return 1;
    const entry = plan.entries.find((e) => e.product_id === product);
    if (entry === undefined) {
      io.err(`${game} 的计划里没有产品「${product}」（erp4 products plan --game ${game} 查看）`);
      return 1;
    }
    for (const line of describeEntry(entry)) io.out(line);
    const accepted = (await request(io, "POST", `${base}/products/${encodeURIComponent(product)}:apply`, {
      body: { plan_digest: entry.digest, ...(backfill === undefined ? {} : { backfill }) },
    })) as Job | undefined;
    if (accepted === undefined) return 1;
    const job = await waitTerminal(io, `${base}/jobs/${accepted.id}`, seconds);
    if (job === undefined) return 1;
    const succeeded = job.state === "SUCCEEDED";
    const write = succeeded ? io.out : io.err;
    write(flag(call, "json") ? JSON.stringify(job) : summarize(job).join("\n"));
    if (succeeded && !flag(call, "json")) {
      const result = job.result as { items_affected: number; items_trashed: number };
      io.out(`已完成：涉及 ${result.items_affected} 件，其中 ${result.items_trashed} 件进了回收站`);
    }
    return succeeded ? 0 : 1;
  },
};

export const productsRecheckCommand: Command = {
  name: "products recheck",
  usage: "products recheck --game 游戏 --product 产品 [--json]",
  summary: "声明里的函数（校验、测量、偏好排序）改了：把产品作为一条「影响旧件」条目加入计划并冻结，之后用 apply 确认",
  options: { game: { type: "string" }, product: { type: "string" }, json: { type: "boolean" } },
  async run(call: Call) {
    const game = text(call, "game");
    const product = text(call, "product");
    if (call.positionals.length > 0 || game === undefined || product === undefined)
      throw new UsageError("用法：erp4 products recheck --game 游戏 --product 产品 [--json]");
    const plan = (await request(
      call.io,
      "POST",
      `${gameUrl(call, game)}/products/${encodeURIComponent(product)}:recheck`,
    )) as Plan | undefined;
    if (plan === undefined) return 1;
    if (flag(call, "json")) call.io.out(JSON.stringify(plan));
    else for (const entry of plan.entries) for (const line of describeEntry(entry)) call.io.out(line);
    return 0;
  },
};

export const PRODUCTS_COMMANDS: readonly Command[] = [
  productsPlanCommand,
  productsApplyCommand,
  productsRecheckCommand,
];
