import type { FastifyPluginAsync } from "fastify";

/**
 * Marks a plugin to register its hooks on the parent instance instead of a child context: Fastify's documented
 * `skip-override` property (what the fastify-plugin package sets), so platform hooks apply to every route.
 */
export function skipOverride<O extends Record<string, unknown>>(plugin: FastifyPluginAsync<O>): FastifyPluginAsync<O> {
  return Object.assign(plugin, { [Symbol.for("skip-override")]: true });
}
