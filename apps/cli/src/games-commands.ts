// `erp4 games retire …`：游戏下线（ADR-0043 §8）。plan 看待下线的游戏与清除计划（G16），apply 带计划摘要确认并等
// `games.retire` 执行完（G17）。业务全在 api；这里只取摘要、带上确认、等 Job。
import type { components } from "@erp4/api-types";
import { apiUrl, type Call, type Command, flag, text, UsageError } from "./cli-types.ts";
import { request } from "./http.ts";
import { parseTimeout, summarize, waitTerminal } from "./job-wait.ts";

type Retirement = components["schemas"]["GameRetirement"];
type Job = components["schemas"]["Job"];

const mebibytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

/** 一个待下线游戏的人读行：逐模块的行数、对象数、字节数，与将删除的生成费用。 */
export function describeRetirement(plan: Retirement): string[] {
  const lines = [`${plan.game_id}（${plan.title}）：最近一次在代码里见到是 ${plan.last_seen_at}`];
  for (const m of plan.modules) lines.push(`  ${m.module}：${m.rows} 行，${m.objects} 个对象，${mebibytes(m.bytes)}`);
  if (plan.cost !== null) {
    const spent = Object.entries(plan.cost.micros)
      .map(([currency, micros]) => `${(micros / 1_000_000).toFixed(2)} ${currency}`)
      .join("、");
    lines.push(
      `  将随之删除的生成费用累计：${spent === "" ? "金额未知" : spent}${plan.cost.status === "PENDING" ? "（含未确认的花费）" : ""}`,
    );
  }
  return lines;
}

async function retirements(call: Call): Promise<Retirement[]> {
  const page = (await request("GET", `${apiUrl(call.io.env)}/api/game-retirements?page_size=100`)) as {
    items: Retirement[];
  };
  return page.items;
}

export const gamesRetirePlanCommand: Command = {
  name: "games retire plan",
  usage: "games retire plan [--json]",
  summary: "待下线的游戏（已登记而代码里不再声明）与清除计划：逐模块的行数、对象数、字节数（G16）",
  options: { json: { type: "boolean" } },
  async run(call: Call) {
    if (call.positionals.length > 0) throw new UsageError("用法：erp4 games retire plan [--json]");
    const plans = await retirements(call);
    if (flag(call, "json")) call.io.out(JSON.stringify(plans));
    else if (plans.length === 0) call.io.out("没有待下线的游戏");
    else for (const plan of plans) for (const line of describeRetirement(plan)) call.io.out(line);
    return 0;
  },
};

const APPLY_USAGE = "用法：erp4 games retire apply --game 游戏 --confirm 游戏 [--timeout 秒] [--json]";

export const gamesRetireApplyCommand: Command = {
  name: "games retire apply",
  usage: "games retire apply --game 游戏 --confirm 游戏 [--timeout 秒] [--json]",
  summary: "确认下线并等 games.retire 执行完（G17）：取消该游戏未结束的 Job，按模块清除全部数据，残留检查后删除登记",
  details: [
    "--confirm 再输入一遍游戏 id；缺它时不发请求，退出 2。清除不可撤销，原件与归档在对象存储里由定时回收",
    "游戏重新出现在代码里（409 GAME_NOT_RETIRED）或计划已变（409 GAME_RETIREMENT_STALE）时先看 plan 再确认",
  ],
  options: {
    game: { type: "string" },
    confirm: { type: "string" },
    timeout: { type: "string" },
    json: { type: "boolean" },
  },
  async run(call: Call) {
    if (call.positionals.length > 0) throw new UsageError(APPLY_USAGE);
    const game = text(call, "game");
    if (game === undefined) throw new UsageError(APPLY_USAGE);
    if (text(call, "confirm") !== game)
      throw new UsageError(`确认会清除这个游戏的全部数据，不可撤销：请用 --confirm ${game} 再输入一遍游戏 id`);
    const seconds = parseTimeout(text(call, "timeout"));
    const { io } = call;
    const plan = (await retirements(call)).find((r) => r.game_id === game);
    if (plan === undefined) {
      io.err(`没有待下线的游戏「${game}」（erp4 games retire plan 查看）`);
      return 1;
    }
    for (const line of describeRetirement(plan)) io.out(line);
    const base = apiUrl(io.env);
    const accepted = (await request("POST", `${base}/api/game-retirements/${encodeURIComponent(game)}:apply`, {
      body: { plan_digest: plan.plan_digest },
    })) as Job;
    // Job 不属于任何游戏：用代码里任一游戏的路径读它（J4 也返回平台级的 Job）。
    const live = (await request("GET", `${base}/api/games?page_size=1`)) as { items: { id: string }[] };
    const scope = live.items[0]?.id;
    if (scope === undefined) throw new UsageError("api 里没有任何游戏，无法读 Job");
    const job = await waitTerminal(io, `${base}/api/games/${encodeURIComponent(scope)}/jobs/${accepted.id}`, seconds);

    const succeeded = job.state === "SUCCEEDED";
    const write = succeeded ? io.out : io.err;
    write(flag(call, "json") ? JSON.stringify(job) : summarize(job).join("\n"));
    if (succeeded && !flag(call, "json")) io.out(`已下线 ${game}`);
    return succeeded ? 0 : 1;
  },
};

export const GAMES_COMMANDS: readonly Command[] = [gamesRetirePlanCommand, gamesRetireApplyCommand];
