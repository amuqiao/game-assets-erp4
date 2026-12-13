// The audio configuration checker (Y2; ADR-0013 §3, ADR-0042 §7): a game that declares a Job type whose call closure — the
// type and every descendant through `child_types` — reaches `audio.generate` but has no audio provider set cannot run
// those types (admission refuses them with AUDIO_PROVIDER_NOT_SET); Y2 reports it once for the game, pointing at its
// audio settings. Games that buy no audio have nothing to set.
import type { ConfigChecker, FrozenRegistry } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import type { SettingsStore } from "../application/ports.ts";
import { AUDIO_GENERATE_JOB_TYPE } from "../contract/index.ts";

/** Whether any of the game's Job types reaches `audio.generate` through `child_types` (the game's types only). */
export function buysAudio(game: GameDeclaration): boolean {
  const children = new Map(game.jobs.map((j) => [j.type, "child_types" in j ? j.child_types : []]));
  const seen = new Set<string>();
  const pending = [...children.keys()];
  for (let type = pending.pop(); type !== undefined; type = pending.pop()) {
    if (type === AUDIO_GENERATE_JOB_TYPE) return true;
    if (seen.has(type)) continue;
    seen.add(type);
    pending.push(...(children.get(type) ?? []));
  }
  return false;
}

export function audioProviderChecker(deps: {
  readonly registry: Pick<FrozenRegistry, "game">;
  readonly settings: Pick<SettingsStore, "get">;
}): ConfigChecker {
  return {
    code: "AUDIO_PROVIDER_NOT_SET",
    async check(tx, gameId) {
      const game = deps.registry.game(gameId);
      if (game === undefined || !buysAudio(game)) return [];
      if ((await deps.settings.get(tx, gameId)) !== undefined) return [];
      return [
        {
          title: "本游戏还没有选择音频供应商",
          detail: "需要生成音频的生产在受理时会被拒绝（AUDIO_PROVIDER_NOT_SET）",
          object: { kind: "AUDIO_SETTINGS", id: gameId, name: "音频设置" },
        },
      ];
    },
  };
}
