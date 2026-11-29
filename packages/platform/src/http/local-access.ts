// Local access guard (ADR-0039 §1): without authentication, any web page could call the local port, so the api
// (1) accepts only loopback `Host` values (DNS rebinding) and (2) requires `X-Client` on every write: a custom header
// forces a CORS preflight, which fails because the api serves no CORS. The play gateway's LAN listener passes its own
// `allowHost` (its public host) and does not require `X-Client` (it only serves GET). A CORS preflight (`OPTIONS` with
// `Access-Control-Request-Method`) never carries `X-Client`, so it passes to the router: inside the play gateway's
// scope `@fastify/cors` answers it, elsewhere no route does and the browser refuses (ADR-0039 §1, ADR-0029 §3).
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { AppError } from "../errors/app-error.ts";
import { skipOverride } from "./plugin.ts";
import { isClientKind } from "./request-context.ts";

const LOOPBACK_NAMES = new Set(["localhost", "127.0.0.1"]);
const SAFE_METHODS = new Set(["GET", "HEAD"]);

/** `localhost` or `127.0.0.1`, with or without a port (ADR-0039: the api listens on 127.0.0.1 only). */
export function isLoopbackHost(host: string): boolean {
  const match = /^([^:]+)(:[0-9]{1,5})?$/.exec(host);
  return match !== null && LOOPBACK_NAMES.has((match[1] as string).toLowerCase());
}

/** A CORS preflight: `OPTIONS` naming the method the browser wants to send. */
function isPreflight(request: FastifyRequest): boolean {
  return request.method === "OPTIONS" && request.headers["access-control-request-method"] !== undefined;
}

export interface LocalAccessOptions extends Record<string, unknown> {
  /** Whether a `Host` value is served; default `isLoopbackHost`. */
  readonly allowHost?: (host: string) => boolean;
  /** Require `X-Client` on non-GET/HEAD requests; default true. */
  readonly requireClientOnWrites?: boolean;
}

const plugin: FastifyPluginAsync<LocalAccessOptions> = async (app, options) => {
  const allowHost = options.allowHost ?? isLoopbackHost;
  const requireClient = options.requireClientOnWrites ?? true;
  app.addHook("onRequest", async (request) => {
    const host = request.headers.host;
    if (host === undefined || !allowHost(host))
      throw new AppError("INVALID_REQUEST", {
        errors: [{ pointer: "/headers/host", code: "NOT_ALLOWED", message: "Host 不是本服务的监听地址" }],
      });
    const client = request.headers["x-client"];
    if (client !== undefined && !isClientKind(client))
      throw new AppError("INVALID_REQUEST", {
        errors: [{ pointer: "/headers/x-client", code: "NOT_ALLOWED", message: "X-Client 只能是 WORKBENCH 或 CLI" }],
      });
    if (requireClient && client === undefined && !SAFE_METHODS.has(request.method) && !isPreflight(request))
      throw new AppError("INVALID_REQUEST", {
        errors: [{ pointer: "/headers/x-client", code: "REQUIRED", message: "写请求必须带 X-Client 请求头" }],
      });
  });
};

/** Registers the local access checks on the root instance. */
export const localAccessPlugin = skipOverride(plugin);
