// Y2 `GET /config-issues` (ADR-0040 §2.10, ADR-0013 §3): a game's runtime configuration problems, read from every
// registered configuration checker through the platform registry the host froze after assembly (the only outlet of
// configuration problems; agent 裁决，M5). Registered by the host like the system routes. The handler arrives with
// M5 2D.
import { defineRoute, type ModuleRoute, ObjectRef, pageOf, pageParams, problemResponses } from "@erp4/platform";
import { z } from "zod";

/** One configuration problem: the checker's code, the problem in words and the object it is about. */
const ConfigIssue = z
  .strictObject({ code: z.string(), title: z.string(), detail: z.string().nullable(), object: ObjectRef.nullable() })
  .meta({ id: "ConfigIssue" });

function notImplemented(block: string): never {
  throw new Error(`Not implemented: M5 ${block}`);
}

export function configIssueRoutes(): ModuleRoute[] {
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
      handler: async () => notImplemented("2D"),
    }),
  ];
}
