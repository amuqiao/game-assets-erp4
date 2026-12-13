// Admission checks of a clip request against the frozen pairs (ADR-0042 §7): which model the request would run on, and
// whether that model's capability dictionary serves it. Shared by `audio.generate`, `audio.custom` and the games'
// `audioModelProblems`.
import { AppError } from "@erp4/platform";
import type { AudioModelNeeds, FrozenAudio } from "../contract/index.ts";
import type { AudioType } from "../contract/schemas.ts";
import { type AudioProblem, hasModel, modelEntry, unsupported } from "../domain/models.ts";

const KEY_OF_TYPE = { SFX: "sfx", MUSIC: "music", VOICE: "voice" } as const;

/** The pair a request of `type` runs on; an empty pair refuses it (AUDIO_PROVIDER_NOT_SET, nothing is paid). */
export function frozenPairOf(frozen: FrozenAudio, type: AudioType) {
  const pair = frozen[KEY_OF_TYPE[type]];
  if (pair === null)
    throw new AppError("AUDIO_PROVIDER_NOT_SET", { detail: `本游戏没有设置类型 ${type} 的音频供应商` });
  return pair;
}

/**
 * Why the model a request would run on cannot serve it (empty when it can). `model` is the request's own override: it
 * must belong to the provider frozen for the request's type, else it is unsupported.
 */
export function modelProblems(frozen: FrozenAudio, needs: AudioModelNeeds, model?: string): AudioProblem[] {
  const pair = frozenPairOf(frozen, needs.type);
  const effective = model ?? pair.model;
  if (!hasModel(pair.provider, effective))
    return [{ code: "AUDIO_MODEL_UNSUPPORTED", message: `供应商 ${pair.provider} 没有模型 ${effective}` }];
  return unsupported(pair.provider, effective, needs);
}

/** Refuses at admission what the request's model cannot serve. */
export function checkModel(frozen: FrozenAudio, needs: AudioModelNeeds, model?: string): void {
  const [problem, ...rest] = modelProblems(frozen, needs, model);
  if (problem === undefined) return;
  throw new AppError(problem.code, { detail: [problem, ...rest].map((p) => p.message).join("；") });
}

/** Whether any set pair's default model can take `references` image references (the root of a consumer asks). */
export function canTakeReferences(frozen: FrozenAudio, references: number): boolean {
  return Object.values(frozen).some(
    (pair) => pair !== null && modelEntry(pair.provider, pair.model).capabilities.max_image_references >= references,
  );
}
