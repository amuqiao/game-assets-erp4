// What 新建生产 remembers per game and Job type in this browser (ADR-0033): the parameters last submitted
// (`erp4:job-params:<game>:<type>`) and the draft of a form not submitted yet (`erp4:job-draft:<game>:<type>`). A form
// opens with the URL's prefill (a preset or 以此参数再生产) first, else the draft, else the last parameters. A stored
// value that does not parse is dropped and reported, so the page can say so.
import { z } from "zod";
import { preferenceKey, readPreference, removePreference, writePreference } from "../../app/preferences.ts";

type Params = Record<string, unknown>;

const PARAMS = z.record(z.string(), z.unknown());

const draftKey = (gameId: string, type: string) => preferenceKey("job-draft", gameId, type);
const lastKey = (gameId: string, type: string) => preferenceKey("job-params", gameId, type);

export type StartSource = "prefill" | "draft" | "last" | "blank";

export interface Start {
  readonly params: Params;
  readonly source: StartSource;
  /** The last submitted parameters, what discarding the draft goes back to. */
  readonly last: Params | undefined;
  /** Stored values that were broken and have been removed. */
  readonly discarded: readonly ("draft" | "last")[];
}

/** The parameters a form of `type` opens with. */
export function startingParams(gameId: string, type: string, prefill: Params | undefined): Start {
  if (prefill !== undefined) return { params: prefill, source: "prefill", last: undefined, discarded: [] };
  const draft = readPreference(draftKey(gameId, type), PARAMS);
  const last = readPreference(lastKey(gameId, type), PARAMS);
  const lastParams = last.status === "ok" ? last.value : undefined;
  const discarded = [
    ...(draft.status === "discarded" ? (["draft"] as const) : []),
    ...(last.status === "discarded" ? (["last"] as const) : []),
  ];
  if (draft.status === "ok") return { params: draft.value, source: "draft", last: lastParams, discarded };
  if (lastParams !== undefined) return { params: lastParams, source: "last", last: lastParams, discarded };
  return { params: {}, source: "blank", last: undefined, discarded };
}

export const saveDraft = (gameId: string, type: string, params: Params): void =>
  writePreference(draftKey(gameId, type), params);

export const discardDraft = (gameId: string, type: string): void => removePreference(draftKey(gameId, type));

/** After a successful submit: these become the last parameters, and the draft is gone. */
export function rememberSubmitted(gameId: string, type: string, params: Params): void {
  writePreference(lastKey(gameId, type), params);
  removePreference(draftKey(gameId, type));
}
