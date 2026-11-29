// The api listener (ADR-0039 §1): platform plugins (request context, Host check, X-Client on writes, problem+json),
// the OpenAPI document and its Swagger UI at `/api/docs` (hidden from the document), every module's routes (grouped
// ones in their prefixed scopes, ADR-0013 §3), the system routes and the player builds at `/players/**`. Used by the
// api process, the offline export and http tests alike.
import { createHttpServer, type ErrorRegistry, type HttpServer, type Logger, type ModuleRoute } from "@erp4/platform";
import swaggerUi from "@fastify/swagger-ui";
import { type ConfigIssueSource, configIssueRoutes } from "../config-issues.ts";
import type { SystemStatus } from "../system-status.ts";
import { type PlayerBuild, registerPlayers } from "./players.ts";
import { registerModuleRoutes } from "./route-groups.ts";
import { systemRoutes } from "./system-routes.ts";

export const OPENAPI_INFO = {
  title: "ERP4 API",
  version: "0.1.0",
  description: "GAERP 内容生产引擎的 HTTP 接口：工作台、CLI 与 AI 助手共用（ADR-0005）。",
} as const;

/** Where the local api serves the Swagger UI of its contract (never on the LAN listener). */
export const DOCS_PREFIX = "/api/docs";

export interface ApiAppOptions {
  readonly logger: Logger;
  readonly errors: ErrorRegistry;
  readonly routes: readonly ModuleRoute[];
  readonly status: () => Promise<SystemStatus>;
  /** Y2's checkers, games and database (`configIssueSource(host, database)`). */
  readonly configIssues: ConfigIssueSource;
  /** Checked player builds (`playerBuilds`); none in the offline export. */
  readonly players: readonly PlayerBuild[];
}

/** Whether a route is a dev command (`dev` tag, ADR-0040 §5.2). */
function isDevRoute(route: ModuleRoute): boolean {
  const tags = (route.schema as { tags?: readonly string[] } | undefined)?.tags ?? [];
  return tags.includes("dev");
}

/**
 * The routes a running api serves: dev commands only with ERP4_DEV_ENDPOINTS=true (otherwise they answer 404). The
 * offline export keeps them all, so the contract always lists D1 (ADR-0040 §2.11).
 */
export function servedRoutes(
  routes: readonly ModuleRoute[],
  options: { readonly devEndpoints: boolean },
): ModuleRoute[] {
  return options.devEndpoints ? [...routes] : routes.filter((route) => !isDevRoute(route));
}

export async function createApiApp(options: ApiAppOptions): Promise<HttpServer> {
  const app = await createHttpServer({ logger: options.logger, errors: options.errors, openapi: OPENAPI_INFO });
  // Its routes are `schema.hide`, so the document (and the 0040 ↔ OpenAPI comparison) never sees them.
  await app.register(swaggerUi, { routePrefix: DOCS_PREFIX });
  await registerModuleRoutes(app, [
    ...options.routes,
    ...systemRoutes(app, options.status),
    ...configIssueRoutes(options.configIssues),
  ]);
  await registerPlayers(app, options.players);
  await app.ready();
  return app;
}
