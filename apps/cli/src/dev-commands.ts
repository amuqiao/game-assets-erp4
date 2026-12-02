// `erp4 dev …`：种子、清空某产品的件、游戏脚手架（ADR-0038 §3、§4）。
import { fileURLToPath } from "node:url";
import { apiUrl, type Call, type Command, text, UsageError } from "./cli-types.ts";
import { request } from "./http.ts";
import { NewGameError, newGame, nextSteps } from "./new-game.ts";
import { httpSeedClient, SEEDS } from "./seed.ts";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

const CLEAR_USAGE = "用法：erp4 dev clear-items --game 游戏 --product 产品 --confirm 产品";

export const devSeedCommand: Command = {
  name: "dev seed",
  usage: "dev seed [游戏]...",
  summary: "经 api 提交免费 Job 写入种子数据（不传则全部游戏；可重复运行）",
  options: {},
  async run(call: Call) {
    const { io } = call;
    const games = call.positionals;
    const unknown = games.filter((game) => SEEDS[game] === undefined);
    if (unknown.length > 0)
      throw new UsageError(`没有游戏「${unknown.join("、")}」的种子（有：${Object.keys(SEEDS).join("、")}）`);
    const client = httpSeedClient({
      base: apiUrl(io.env),
      sleep: io.sleep,
      log: io.out,
    });
    for (const game of games.length > 0 ? games : Object.keys(SEEDS)) {
      io.out(`种子：${game}`);
      try {
        await (SEEDS[game] as (typeof SEEDS)[string])(client);
      } catch (error) {
        // api 拒绝或 Job 失败：一行报告，种子在此中止。
        if (!(error instanceof Error)) throw error;
        io.err(`种子 ${game} 中止：${error.message}`);
        return 1;
      }
    }
    io.out("种子写入完成");
    return 0;
  },
};

export const devClearItemsCommand: Command = {
  name: "dev clear-items",
  usage: "dev clear-items --game 游戏 --product 产品 --confirm 产品",
  summary: "物理清空某产品的全部件（含回收站）；有任何持有者（册、产物、未完成的 Job）整体拒绝",
  details: ["--confirm 再输入一遍产品 id，不等时 api 回 422 DEV_CONFIRMATION_MISMATCH；缺它时不发请求，退出 2"],
  options: { game: { type: "string" }, product: { type: "string" }, confirm: { type: "string" } },
  async run(call: Call) {
    if (call.positionals.length > 0) throw new UsageError(CLEAR_USAGE);
    const game = text(call, "game");
    const product = text(call, "product");
    const confirm = text(call, "confirm");
    if (game === undefined || product === undefined) throw new UsageError(CLEAR_USAGE);
    if (confirm === undefined) throw new UsageError(`清空不可恢复：请用 --confirm ${product} 再输入一遍产品 id`);
    const url = `${apiUrl(call.io.env)}/api/games/${encodeURIComponent(game)}/items:clear`;
    const body = (await request(call.io, "POST", url, { body: { product_id: product, confirm } })) as
      | { deleted: number }
      | undefined;
    if (body === undefined) return 1;
    call.io.out(`已清空 ${game}/${product} 的 ${body.deleted} 件`);
    return 0;
  },
};

export const devNewGameCommand: Command = {
  name: "dev new-game",
  usage: "dev new-game <id>",
  summary: "复制 games/example 为新游戏并改名（只改仓库文件，不调 api，打印接入步骤）",
  options: {},
  async run(call: Call) {
    const [id, ...extra] = call.positionals;
    if (id === undefined || extra.length > 0) throw new UsageError("用法：erp4 dev new-game <id>");
    try {
      const { files } = await newGame(call.io.repoRoot ?? REPO_ROOT, id);
      call.io.out(`已生成 games/${id}（${files.length} 个文件）。下一步：`);
      for (const step of nextSteps(id)) call.io.out(`  ${step}`);
      return 0;
    } catch (error) {
      if (!(error instanceof NewGameError)) throw error;
      call.io.err(error.message);
      return 1;
    }
  },
};
