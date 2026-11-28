// Composition root: lists every module and game explicitly and assembles them (two-phase, ADR-0013). Filled in M1 step 5.
import { exampleGame } from "@erp4/game-example/module";
import { gamesModule } from "@erp4/mod-games/module";

export const modules = [gamesModule] as const;
export const games = [exampleGame] as const;
