// Y1 and Y3 (ADR-0040 §2.10): the system status and the contract itself, without the game prefix (§5.5).
import { COMPONENT_STATUSES, defineRoute, type HttpServer, type ModuleRoute, problemResponses } from "@erp4/platform";
import { z } from "zod";
import type { SystemStatus } from "../system-status.ts";

const ComponentStatus = z.enum(COMPONENT_STATUSES).meta({ id: "ComponentStatus" });

const SystemStatusSchema = z
  .strictObject({
    database: z.strictObject({ status: ComponentStatus, migration_version: z.string().nullable() }),
    object_storage: z.strictObject({ status: ComponentStatus }),
    worker: z.strictObject({ status: ComponentStatus, last_heartbeat_at: z.iso.datetime().nullable() }),
    play_gateway: z.strictObject({ status: ComponentStatus, address: z.string().nullable() }),
    config_issues: z.array(z.strictObject({ code: z.string(), title: z.string(), detail: z.string().nullable() })),
  })
  .meta({ id: "SystemStatus" }) satisfies z.ZodType<SystemStatus>;

/** The OpenAPI 3.1 document; its content is the contract, so only the version member is typed here. */
const OpenApiDocument = z.looseObject({ openapi: z.string() }).meta({ id: "OpenApiDocument" });

export function systemRoutes(app: HttpServer, status: () => Promise<SystemStatus>): ModuleRoute[] {
  return [
    defineRoute({
      method: "GET",
      url: "/api/system-status",
      schema: {
        operationId: "getSystemStatus",
        tags: ["system"],
        summary: "系统状态（下游故障也返回 200，用各组件 status 表达）",
        response: { 200: SystemStatusSchema, ...problemResponses() },
      },
      handler: async () => status(),
    }),
    defineRoute({
      method: "GET",
      url: "/api/openapi.json",
      schema: {
        operationId: "getOpenApi",
        tags: ["system"],
        summary: "OpenAPI 3.1 合同",
        response: { 200: OpenApiDocument, ...problemResponses() },
      },
      handler: async () => app.swagger() as z.input<typeof OpenApiDocument>,
    }),
  ];
}
