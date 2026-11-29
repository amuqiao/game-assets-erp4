// A route as a module declares it (ADR-0013 §3): Fastify route options typed by the zod schemas, so the handler sees
// parsed parameters and must return what the response schema says. Registered on the api listener by the host.
import type {
  ContextConfigDefault,
  RawReplyDefaultExpression,
  RawRequestDefaultExpression,
  RawServerDefault,
  RouteGenericInterface,
  RouteOptions,
} from "fastify";
import type { FastifyZodOpenApiSchema, FastifyZodOpenApiTypeProvider } from "fastify-zod-openapi";
import { z } from "zod";
import type { ModuleRoute } from "../module/define-module.ts";
import { CLIENT_KINDS } from "../shared/enums.ts";

export type ZodRoute<S extends FastifyZodOpenApiSchema> = RouteOptions<
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  RouteGenericInterface,
  ContextConfigDefault,
  S,
  FastifyZodOpenApiTypeProvider
>;

/**
 * Declares a route; identity at runtime, typed so the handler sees what the schemas parse. `group` names the route
 * group the host registers it in (ADR-0013 §3); its `url` is still the full path.
 */
export function defineRoute<const S extends FastifyZodOpenApiSchema>(
  route: ZodRoute<S> & { schema: S; readonly group?: string },
): ModuleRoute {
  return route as unknown as ModuleRoute;
}

/** The `X-Client` header every write declares (ADR-0006 §3; the local access plugin enforces it). */
export const clientHeaders = z.looseObject({ "x-client": z.enum(CLIENT_KINDS) });

/**
 * A custom method path on one resource (AIP-136, ADR-0004 M1 结论): `customMethodPath("/api/games/:game_id/albums",
 * "album_id", "publish")` → `/api/games/:game_id/albums/:album_id([^:/]+)::publish`, which Fastify routes and the
 * document renders as `/albums/{album_id}:publish`.
 */
export function customMethodPath(collection: string, idParam: string, verb: string): string {
  return `${collection}/:${idParam}([^:/]+)::${verb}`;
}

/** A custom method on a collection: `/api/games/:game_id/items::search` → `/items:search`. */
export function collectionMethodPath(collection: string, verb: string): string {
  return `${collection}::${verb}`;
}
