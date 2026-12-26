import { sourcePng } from "@erp4/sdk/png/trace";
import { apiUrl, type Command, flag, text, UsageError } from "../cli-types.ts";
import { download, request } from "../http.ts";
import { parseTimeout, summarize, waitTerminal } from "../job-wait.ts";
import { registeredJobTypes } from "../production-flow.ts";

export const exportSource: Command = {
  name: "image source",
  usage: "image source <游戏> <原件ID> --out <文件.png>",
  summary: "下载带来源标记的 PNG 副本，保留库内原件",
  options: { out: { type: "string" } },
  async run(call) {
    const [game, id, ...extra] = call.positionals;
    const out = text(call, "out");
    if (!game || !id || extra.length || !out) throw new UsageError("请指定游戏、原件 ID 和 --out 路径");
    const url = `${apiUrl(call.io.env)}/api/games/${encodeURIComponent(game)}/items/${encodeURIComponent(id)}`;
    const item = (await request("GET", url)) as { product_id: string; content: { sha256: string; media_type: string } };
    const types = await registeredJobTypes(`${apiUrl(call.io.env)}/api/games/${encodeURIComponent(game)}`);
    if (
      item.content.media_type !== "image/png" ||
      !types.some((job) => job.visibility === "PUBLIC" && job.params_schema["x-png-source-product"] === item.product_id)
    )
      throw new UsageError("该产品没有公开的 PNG 交接入口");
    const png = await sourcePng(await download(url + "/content"), id, item.content.sha256);
    await call.io.writeFile(out, png);
    call.io.out(out);
    return 0;
  },
};

export const importOutput: Command = {
  name: "image derive",
  usage: "image derive <游戏> <成品.png> --type <任务类型> [--title 名称] [--json] [--timeout 秒]",
  summary: "提交带来源 PNG 到指定的成品导入任务，等待验收",
  options: {
    type: { type: "string" },
    title: { type: "string" },
    json: { type: "boolean" },
    timeout: { type: "string" },
  },
  async run(call) {
    const [game, path, ...extra] = call.positionals;
    const type = text(call, "type"),
      title = text(call, "title");
    if (!game || !path || extra.length || !type) throw new UsageError("请指定游戏、成品 PNG 和 --type 任务类型");
    const seconds = parseTimeout(text(call, "timeout"));
    const gameUrl = `${apiUrl(call.io.env)}/api/games/${encodeURIComponent(game)}`;
    const types = await registeredJobTypes(gameUrl);
    if (
      !types.some(
        (job) =>
          job.type === type &&
          job.visibility === "PUBLIC" &&
          typeof job.params_schema["x-png-source-product"] === "string",
      )
    )
      throw new UsageError("请选择支持 PNG 交接的公开任务");
    const base = gameUrl + "/jobs";
    const image = Buffer.from(await call.io.readBytes(path)).toString("base64");
    const submitted = (await request("POST", base, {
      headers: { "Idempotency-Key": crypto.randomUUID() },
      body: { type, params: { image, ...(title ? { title } : {}) } },
    })) as { id: string };
    const job = await waitTerminal(call.io, `${base}/${encodeURIComponent(submitted.id)}`, seconds);
    call.io.out(flag(call, "json") ? JSON.stringify(job) : summarize(job).join("\n"));
    return job.state === "SUCCEEDED" ? 0 : 1;
  },
};
