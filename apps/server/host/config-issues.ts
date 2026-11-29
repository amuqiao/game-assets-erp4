// Y2 `GET /config-issues` (ADR-0040 §2.10, ADR-0013 §3): a game's runtime configuration problems, read from every
// registered configuration checker through the platform registry the host froze after assembly (the only outlet of
// configuration problems; agent 裁决，M5). Registered by the host like the system routes; one read transaction, every
// checker run in code order, then the requested page of that list.
import {
  AppError,
  type ConfigIssues,
  type Database,
  defineRoute,
  type FrozenRegistry,
  type ModuleRoute,
  ObjectRef,
  pageOf,
  pageParams,
  pageResult,
  problemResponses,
} from "@erp4/platform";
import { z } from "zod";
import type { Host } from "./index.ts";

/** One configuration problem: the checker's code, the problem in words and the object it is about. */
const ConfigIssue = z
  .strictObject({ code: z.string(), title: z.string(), detail: z.string().nullable(), object: ObjectRef.nullable() })
  .meta({ id: "ConfigIssue" });

/** What Y2 reads: the frozen checkers (`Host.configIssues`), the games and the database. */
export interface ConfigIssueSource {
  readonly issues: ConfigIssues;
  readonly registry: Pick<FrozenRegistry, "game">;
  readonly database: Pick<Database, "transaction">;
}

/** Y2's source on an assembled host. */
export function configIssueSource(
  host: Pick<Host, "configIssues" | "assembled">,
  database: Pick<Database, "transaction">,
): ConfigIssueSource {
  return { issues: host.configIssues, registry: host.assembled.registry, database };
}

export function configIssueRoutes(source: ConfigIssueSource): ModuleRoute[] {
  return [
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/config-issues",
      schema: {
        operationId: "listConfigIssues",
        tags: ["system"],
        summary: "游戏级配置问题（读时由登记的配置检查器算出，固定按 code）",
        params: z.strictObject({ game_id: z.string() }),
        querystring: z.strictObject(pageParams),
        response: { 200: pageOf(ConfigIssue).meta({ id: "ConfigIssuePage" }), ...problemResponses(404) },
      },
      handler: async (request) => {
        const gameId = request.params.game_id;
        if (source.registry.game(gameId) === undefined) throw new AppError("GAME_NOT_FOUND", { detail: gameId });
        const all = await source.database.transaction((tx) => source.issues.issues(tx, gameId));
        const { page, page_size } = request.query;
        const items = all.slice((page - 1) * page_size, page * page_size).map((i) => ({
          code: i.code,
          title: i.title,
          detail: i.detail,
          object: i.object,
        }));
        return pageResult(items, all.length, request.query);
      },
    }),
  ];
}
