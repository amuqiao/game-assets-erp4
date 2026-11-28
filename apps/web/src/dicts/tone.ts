// The five tag classes (ADR-0035 §2); the state class has two looks. Which class a value belongs to is decided here,
// beside its Chinese word (ADR-0011 §1); `StatusTag` is the only renderer.
export type Tone =
  /** Needs attention: a solid tag in a semantic colour (queued, running, failed, paused…). */
  | { readonly kind: "attention"; readonly color: "processing" | "error" | "warning" }
  /** Final or normal: a small dot and grey text (succeeded, canceled, up…). */
  | { readonly kind: "settled"; readonly dot: "success" | "default" }
  /** A mark: primary outline (recommended, required input, measured attribute…). */
  | { readonly kind: "mark" }
  /** A neutral platform category: grey tag (origin, kind…). */
  | { readonly kind: "neutral" }
  /** A game enum value: one of six category colours by declaration order. */
  | { readonly kind: "enum"; readonly index: number }
  /** A grade: graded in the primary tint, ungraded and pending grey. */
  | { readonly kind: "grade"; readonly graded: boolean };

export interface DictEntry {
  readonly title: string;
  readonly tone: Tone;
}

export const NEUTRAL: Tone = { kind: "neutral" };
export const MARK: Tone = { kind: "mark" };
