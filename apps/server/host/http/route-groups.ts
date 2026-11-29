// Route groups (ADR-0013 §3): a module route with a `group` is registered in that group's encapsulated Fastify scope,
// under a dedicated prefix, together with the plugins only the group needs. The prefix must not be a string prefix of
// any other route: `@fastify/cors` adds `OPTIONS <prefix>*` to the global router, which matches by string prefix
// (M4 research: `/play` would also answer `/playground`). Today the only group is the play gateway (ADR-0029 §3).

import type { ModuleRoute } from "@erp4/platform";
import cors from "@fastify/cors";
import type { FastifyInstance } from "fastify";

export interface RouteGroup {
  /** Starts and ends with `/`; every route of the group starts with it, no other route does. */
  readonly prefix: string;
  /** Plugins of the group's scope, registered before its routes. */
  register(scope: FastifyInstance): Promise<void>;
}

/**
 * The play gateway W1–W3: CORS for the sandboxed player iframe only (`Origin: null`, matched as an array so other
 * origins get no `Access-Control-Allow-Origin` and `Vary: Origin` is set), GET only, the `Authorization` header only,
 * strict preflight. CORS is not a server-side defence (the browser enforces it): the token is, and writes stay behind
 * `X-Client`, which no preflight here allows (ADR-0029 §3, ADR-0039 §1).
 */
export const PLAY_GATEWAY: RouteGroup = {
  prefix: "/api/play/",
  async register(scope) {
    await scope.register(cors, {
      origin: ["null"],
      methods: ["GET"],
      allowedHeaders: ["Authorization"],
      exposedHeaders: ["ETag"],
      strictPreflight: true,
    });
  },
};

export const ROUTE_GROUPS: Readonly<Record<string, RouteGroup>> = { "play-gateway": PLAY_GATEWAY };

/** What is wrong with the routes' groups: unknown groups, routes outside their prefix, prefixes shadowing other routes. */
export function routeGroupProblems(
  routes: readonly ModuleRoute[],
  groups: Readonly<Record<string, RouteGroup>> = ROUTE_GROUPS,
): string[] {
  const problems: string[] = [];
  for (const [name, group] of Object.entries(groups))
    if (!/^\/.+\/$/.test(group.prefix))
      problems.push(`route group ${name}: prefix ${group.prefix} must start and end with /`);
  for (const route of routes) {
    if (route.group === undefined) {
      for (const [name, group] of Object.entries(groups))
        if (route.url.startsWith(group.prefix))
          problems.push(`route ${route.url} is not in group ${name} but starts with its prefix ${group.prefix}`);
      continue;
    }
    const group = groups[route.group];
    if (group === undefined) problems.push(`route ${route.url} names unknown route group ${route.group}`);
    else if (!route.url.startsWith(group.prefix) || route.url.length === group.prefix.length)
      problems.push(`route ${route.url} of group ${route.group} is not under its prefix ${group.prefix}`);
  }
  return problems;
}

/** A route as Fastify takes it: the module's `group` removed, the url relative to `prefix` when given. */
function fastifyRoute(route: ModuleRoute, prefix?: string): ModuleRoute {
  const { group: _group, ...options } = route;
  return prefix === undefined ? options : { ...options, url: route.url.slice(prefix.length - 1) };
}

/**
 * Registers ungrouped routes on `app` and each group's routes in its own prefixed scope (with its plugins). Throws on
 * any `routeGroupProblems`. `only` limits it to the listed groups (the LAN listener serves the play gateway alone).
 */
export async function registerModuleRoutes(
  app: FastifyInstance,
  routes: readonly ModuleRoute[],
  options: { readonly groups?: Readonly<Record<string, RouteGroup>>; readonly only?: readonly string[] } = {},
): Promise<void> {
  const groups = options.groups ?? ROUTE_GROUPS;
  const problems = routeGroupProblems(routes, groups);
  if (problems.length > 0) throw new Error(`Route groups:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  const only = options.only === undefined ? undefined : new Set(options.only);
  if (only === undefined) for (const route of routes) if (route.group === undefined) app.route(fastifyRoute(route));
  for (const [name, group] of Object.entries(groups)) {
    if (only !== undefined && !only.has(name)) continue;
    const members = routes.filter((route) => route.group === name);
    if (members.length === 0) continue;
    await app.register(
      async (scope) => {
        await group.register(scope);
        for (const route of members) scope.route(fastifyRoute(route, group.prefix));
      },
      { prefix: group.prefix },
    );
  }
}
