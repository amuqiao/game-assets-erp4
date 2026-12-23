// The platform registries built before phase 2 and callable once frozen (ADR-0013 §2「装配前建、冻结后可调用」): the
// holders of every reference checker, the trash kinds and the configuration checkers. Modules build in `depends` order,
// so a module cannot see what later ones register (items deletes, but albums and jobs hold items); these registries
// are handed to every module through `ctx.platform` before any is built, and the host freezes them with what all
// modules registered right where it freezes the Job engine. A call before that throws: building may keep them, never
// call them. There is no "maybe ready" state in between.
import type { Tx } from "../db/tx.ts";
import type { ObjectKind } from "../shared/enums.ts";
import type {
  ConfigChecker,
  ConfigIssue,
  Holding,
  ReferenceChecker,
  References,
  TrashKind,
  TrashKinds,
  UpgradeContract,
  UpgradeContracts,
} from "./define-module.ts";
import { type GameData, type GameDataRegistry, orderGameData } from "./game-data.ts";

/** What every module registered, in assembly order. */
export interface PlatformRegistrations {
  readonly referenceCheckers: readonly ReferenceChecker[];
  readonly trashKinds: readonly TrashKind[];
  readonly configCheckers: readonly ConfigChecker[];
  readonly gameData: readonly GameData[];
  readonly upgradeContracts: readonly UpgradeContract[];
}

/** A configuration problem with the checker's code (one row of Y2). */
export interface CodedConfigIssue extends ConfigIssue {
  readonly code: string;
}

/** Every configuration checker run for one game (Y2 `GET /config-issues`, summed up by the host). */
export interface ConfigIssues {
  /** Ordered by code, then in the order each checker returned them. */
  issues(tx: Tx, gameId: string): Promise<readonly CodedConfigIssue[]>;
}

export interface PlatformRegistries {
  readonly references: References;
  readonly trash: TrashKinds;
  readonly configIssues: ConfigIssues;
  readonly gameData: GameDataRegistry;
  readonly upgradeContracts: UpgradeContracts;
  /** Binds the registrations and freezes; once, after phase 2. */
  freeze(registrations: PlatformRegistrations): void;
}

export function createPlatformRegistries(): PlatformRegistries {
  let frozen: PlatformRegistrations | undefined;
  const bound = (what: string): PlatformRegistrations => {
    if (frozen === undefined)
      throw new Error(`The platform registries are not frozen: ${what} is callable only after assembly`);
    return frozen;
  };

  return {
    references: Object.freeze({
      async holders(tx: Tx, kind: ObjectKind, ids: readonly string[]): Promise<readonly Holding[]> {
        const checkers = bound("references.holders").referenceCheckers.filter((c) => c.kind === kind);
        if (ids.length === 0) return [];
        const found: Holding[] = [];
        for (const checker of checkers) found.push(...(await checker.check(tx, ids)));
        return found;
      },
    }),
    trash: Object.freeze({
      all: () => bound("trash.all").trashKinds,
      get: (kind: string) => bound("trash.get").trashKinds.find((t) => t.kind === kind),
    }),
    configIssues: Object.freeze({
      async issues(tx: Tx, gameId: string): Promise<readonly CodedConfigIssue[]> {
        const checkers = [...bound("configIssues.issues").configCheckers].sort((a, b) =>
          a.code < b.code ? -1 : a.code > b.code ? 1 : 0,
        );
        const found: CodedConfigIssue[] = [];
        for (const checker of checkers)
          for (const issue of await checker.check(tx, gameId)) found.push({ code: checker.code, ...issue });
        return found;
      },
    }),
    gameData: Object.freeze({
      ordered: () => orderGameData(bound("gameData.ordered").gameData),
    }),
    upgradeContracts: Object.freeze({
      get: (name: string) => bound("upgradeContracts.get").upgradeContracts.find((c) => c.name === name),
    }),
    freeze(registrations) {
      if (frozen !== undefined) throw new Error("The platform registries are frozen already");
      frozen = Object.freeze({
        referenceCheckers: Object.freeze([...registrations.referenceCheckers]),
        trashKinds: Object.freeze([...registrations.trashKinds]),
        configCheckers: Object.freeze([...registrations.configCheckers]),
        gameData: Object.freeze([...registrations.gameData]),
        upgradeContracts: Object.freeze([...registrations.upgradeContracts]),
      });
    },
  };
}
