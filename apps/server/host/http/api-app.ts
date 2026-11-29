// The api listener (ADR-0039 §1): platform plugins (request context, Host check, X-Client on writes, problem+json),
// the OpenAPI document, every module's routes (grouped ones in their prefixed scopes, ADR-0013 §3) and the system
// routes. Used by the api process, the offline export and http tests alike.
import { createHttpServer, type ErrorRegistry, type HttpServer, type Logger, type ModuleRoute } from "@erp4/platform";
import type { SystemStatus } from "../system-status.ts";
import { registerModuleRoutes } from "./route-groups.ts";
import { systemRoutes } from "./system-routes.ts";

export const OPENAPI_INFO = {
  title: "ERP4 API",
  version: "0.1.0",
  description: "GAERP 内容生产引擎的 HTTP 接口：工作台、CLI 与 AI 助手共用（ADR-0005）。",
} as const;

export interface ApiAppOptions {
  readonly logger: Logger;
  readonly errors: ErrorRegistry;
  readonly routes: readonly ModuleRoute[];
  readonly status: () => Promise<SystemStatus>;
}

export async function createApiApp(options: ApiAppOptions): Promise<HttpServer> {
  const app = await createHttpServer({ logger: options.logger, errors: options.errors, openapi: OPENAPI_INFO });
  await registerModuleRoutes(app, [...options.routes, ...systemRoutes(app, options.status)]);
  await app.ready();
  return app;
}
