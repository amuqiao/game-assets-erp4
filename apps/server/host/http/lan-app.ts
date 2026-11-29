// The LAN play listener (ADR-0029 §4, ADR-0039 §1): a second Fastify instance in the api process that serves only the
// `play-gateway` route group and the player builds; every other path is a 404. It answers only the configured public
// `Host` (port included, without case), needs no `X-Client` (nothing here writes) and publishes no document.

import { PLAY_GATEWAY_GROUP } from "@erp4/mod-play";
import {
  createHttpServer,
  type ErrorRegistry,
  type HttpServer,
  isPublicHost,
  type Logger,
  type ModuleRoute,
} from "@erp4/platform";
import { type PlayerBuild, registerPlayers } from "./players.ts";
import { registerModuleRoutes } from "./route-groups.ts";

export interface LanAppOptions {
  readonly logger: Logger;
  readonly errors: ErrorRegistry;
  /** Every assembled route: only the play gateway's group is registered. */
  readonly routes: readonly ModuleRoute[];
  readonly players: readonly PlayerBuild[];
  /** `ERP4_PLAY_PUBLIC_HOST`, e.g. `192.168.1.5:5402`. */
  readonly publicHost: string;
}

export async function createLanApp(options: LanAppOptions): Promise<HttpServer> {
  const app = await createHttpServer({
    logger: options.logger,
    errors: options.errors,
    access: { allowHost: (host) => isPublicHost(host, options.publicHost), requireClientOnWrites: false },
  });
  await registerModuleRoutes(app, options.routes, { only: [PLAY_GATEWAY_GROUP] });
  await registerPlayers(app, options.players);
  await app.ready();
  return app;
}
