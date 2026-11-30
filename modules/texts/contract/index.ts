// Public contract of the texts module (pure declarations): its id, the Job type name games submit, errors and resource
// schemas. No other module depends on `texts` (ADR-0042 §1): games reach it by submitting `texts.generate` children.
export const TEXTS_MODULE_ID = "texts";

/** The platform Job type that makes one text-model request (ADR-0042 §2). */
export const TEXTS_GENERATE_JOB_TYPE = "texts.generate";

/** The provider request timeout (ADR-0042 §2): the SDK's `timeout` and part of the deadline gate before sending. */
export const TEXT_PROVIDER_TIMEOUT_MS = 120_000;

export { TEXTS_ERRORS, type TextsErrorCode } from "./errors.ts";
export {
  TEXT_PROVIDERS,
  TextModel,
  type TextProvider,
  TextProviderOption,
  TextProviderSchema,
  TextSettings,
} from "./schemas.ts";

/** The provider and model frozen into a root's basis at admission (ADR-0042 §2). */
export interface FrozenTextProvider {
  readonly provider: "OPENAI" | "FAKE";
  readonly model: string;
}
