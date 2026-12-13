// G12–G15 (ADR-0040 §2.1, ADR-0043): the plan, a confirmation (an object action answering 202 + Job, a same-key replay
// 200 + `Idempotency-Replayed`), the recheck and a product's change history. Routes parse, refuse an unknown game
// before opening a transaction, open it and call the use cases.
import { JobSchema } from "@erp4/jobs";
import { ProductChangeRecord, ProductPlan } from "@erp4/mod-games";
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
  type Tx,
} from "@erp4/platform";
import { z } from "zod";
import { submitApply } from "../application/admit.ts";
import { type ProductsDeps, requireGame } from "../application/deps.ts";
import { recheckProduct } from "../application/recheck.ts";
import { ProductApplication } from "../contract/schemas.ts";

const TAG = "products";
const gameParams = z.strictObject({ game_id: z.string() });
const productParams = z.strictObject({ game_id: z.string(), product_id: z.string() });
const applyHeaders = clientHeaders.extend({ "idempotency-key": idempotencyKeyHeader });
const PRODUCTS = "/api/games/:game_id/products";

const json = <S extends z.ZodType>(description: string, schema: S) => ({
  description,
  content: { "application/json": { schema } },
});

export interface ProductsRouteDeps {
  readonly deps: ProductsDeps;
  readonly database: Pick<Database, "transaction">;
}

export function productsRoutes({ deps, database }: ProductsRouteDeps): ModuleRoute[] {
  /** Refuses an unknown game, then runs `work` in one transaction. */
  const run = <T>(gameId: string, work: (tx: Tx) => Promise<T>): Promise<T> => {
    requireGame(deps, gameId);
    return database.transaction(work);
  };
  return [
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/product-plan",
      schema: {
        operationId: "getProductPlan",
        tags: [TAG],
        summary: "产品变更计划（待确认的影响旧件、改名与删除）",
        params: gameParams,
        response: { 200: ProductPlan, ...problemResponses(404) },
      },
      handler: async (request) => run(request.params.game_id, (tx) => deps.games.readPlan(tx, request.params.game_id)),
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(PRODUCTS, "product_id", "apply"),
      schema: {
        operationId: "applyProduct",
        tags: [TAG],
        summary: "确认一条计划条目并执行（对象动作 Job）",
        params: productParams,
        headers: applyHeaders,
        body: ProductApplication,
        response: {
          200: json("同一幂等键与参数的重放（Job，带 Idempotency-Replayed）", JobSchema),
          202: json("已受理（target = PRODUCT / apply）", JobSchema),
          ...problemResponses(404, 409, 422),
        },
      },
      handler: async (request, reply) => {
        const { game_id, product_id } = request.params;
        const outcome = await run(game_id, (tx) =>
          submitApply(tx, deps, game_id, product_id, {
            body: request.body,
            idempotencyKey: request.headers["idempotency-key"],
          }),
        );
        reply.header("location", `/api/games/${game_id}/jobs/${outcome.job.id}`);
        if (outcome.replayed) return reply.code(200).header("idempotency-replayed", "true").send(outcome.job);
        return reply.code(202).send(outcome.job);
      },
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(PRODUCTS, "product_id", "recheck"),
      schema: {
        operationId: "recheckProduct",
        tags: [TAG],
        summary: "声明里的函数改了，按新代码重校（把产品作为影响旧件的条目加入计划并冻结）",
        params: productParams,
        headers: clientHeaders,
        response: { 200: ProductPlan, ...problemResponses(404, 422) },
      },
      handler: async (request) => {
        const { game_id, product_id } = request.params;
        return run(game_id, (tx) => recheckProduct(tx, deps, game_id, product_id));
      },
    }),
    defineRoute({
      method: "GET",
      url: `${PRODUCTS}/:product_id/changes`,
      schema: {
        operationId: "listProductChanges",
        tags: [TAG],
        summary: "产品的变更历史（按时间倒序，已删除的产品也可查）",
        params: productParams,
        querystring: z.strictObject(pageParams),
        response: {
          200: pageOf(ProductChangeRecord).meta({ id: "ProductChangeRecordPage" }),
          ...problemResponses(404),
        },
      },
      handler: async (request) => {
        const { game_id, product_id } = request.params;
        return run(game_id, (tx) => deps.games.listChanges(tx, game_id, product_id, request.query));
      },
    }),
  ];
}
