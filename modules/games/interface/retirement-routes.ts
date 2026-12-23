// G16、G17（ADR-0040 §2.1，ADR-0043 §8）：待下线的游戏与确认下线。无游戏前缀（下线的游戏不在代码里，没有前缀可用）。
// 确认是对象动作：202 + Job（同一幂等键与参数的重放 200 + `Idempotency-Replayed`）。
import { JobSchema } from "@erp4/jobs";
import {
  clientHeaders,
  customMethodPath,
  type Database,
  defineRoute,
  idempotencyKeyHeader,
  type ModuleRoute,
  pageOf,
  pageParams,
  problemResponses,
} from "@erp4/platform";
import { z } from "zod";
import { listRetirements, type RetireDeps, submitRetire } from "../application/retirement.ts";
import { GameRetirement, GameRetirementApplication } from "../contract/retirement.ts";

const TAG = "games";
const PATH = "/api/game-retirements";
const retirementParams = z.strictObject({ game_id: z.string() });
const applyHeaders = clientHeaders.extend({ "idempotency-key": idempotencyKeyHeader });

const json = <S extends z.ZodType>(description: string, schema: S) => ({
  description,
  content: { "application/json": { schema } },
});

export function retirementRoutes(
  deps: RetireDeps & { readonly database: Pick<Database, "transaction"> },
): ModuleRoute[] {
  return [
    defineRoute({
      method: "GET",
      url: PATH,
      schema: {
        operationId: "listGameRetirements",
        tags: [TAG],
        summary: "待下线的游戏与清除计划（逐模块的行数、对象数、字节数与将删除的生成费用）",
        querystring: z.strictObject(pageParams),
        response: { 200: pageOf(GameRetirement).meta({ id: "GameRetirementPage" }), ...problemResponses() },
      },
      handler: async (request) => deps.database.transaction((tx) => listRetirements(tx, deps, request.query)),
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(PATH, "game_id", "apply"),
      schema: {
        operationId: "applyGameRetirement",
        tags: [TAG],
        summary: "确认下线并清除数据（对象动作 Job，不属于任何游戏）",
        params: retirementParams,
        headers: applyHeaders,
        body: GameRetirementApplication,
        response: {
          200: json("同一幂等键与参数的重放（Job，带 Idempotency-Replayed）", JobSchema),
          202: json("已受理（target = GAME / retire）", JobSchema),
          ...problemResponses(404, 409),
        },
      },
      handler: async (request, reply) => {
        const outcome = await deps.database.transaction((tx) =>
          submitRetire(tx, deps, request.params.game_id, {
            plan_digest: request.body.plan_digest,
            idempotencyKey: request.headers["idempotency-key"],
          }),
        );
        if (outcome.replayed) return reply.code(200).header("idempotency-replayed", "true").send(outcome.job);
        return reply.code(202).send(outcome.job);
      },
    }),
  ];
}
