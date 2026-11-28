// Module assembly (defineModule), imported only by apps/server/host. Filled in M1 step 5.
import { GAMES_MODULE_ID } from "./contract/index.ts";

export const gamesModule = { id: GAMES_MODULE_ID } as const;
