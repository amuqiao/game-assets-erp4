// The request contract of texts.generate (ADR-0019 §9) and the model capabilities checked at admission (§11): strict
// parameters, the conditional `temperature` / `top_p` of gpt-6-luna (only with effort none, measured), models that
// allow nothing extra, the fake that accepts everything; refusals are TEXT_PARAM_UNSUPPORTED / TEXT_MODEL_UNKNOWN.
import { AppError } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import { checkAdmission } from "../../application/generate.ts";
import { TEXT_PROVIDER_ENTRIES, textModel } from "../../domain/models.ts";
import { knobProblems } from "../../domain/params.ts";
import { GenerateParams, TEXT_LIMITS } from "../../interface/jobs.ts";

const base = {
  messages: [{ role: "user", content: "hello" }],
  output: { kind: "TEXT" },
  max_output_tokens: 1_000,
} as const;

const codeOf = (work: () => void): string | null => {
  try {
    work();
    return null;
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
};

describe("parameters", () => {
  test("strict: unknown keys are refused, at the top, in messages and in the output", () => {
    expect(GenerateParams.safeParse(base).success).toBe(true);
    expect(GenerateParams.safeParse({ ...base, seed: 1 }).success).toBe(false);
    expect(GenerateParams.safeParse({ ...base, messages: [{ role: "user", content: "x", name: "a" }] }).success).toBe(
      false,
    );
    expect(GenerateParams.safeParse({ ...base, output: { kind: "TEXT", schema: {} } }).success).toBe(false);
  });

  test("messages: system and user only, 1–8 of them, at most 32 000 characters in total", () => {
    expect(GenerateParams.safeParse({ ...base, messages: [] }).success).toBe(false);
    expect(GenerateParams.safeParse({ ...base, messages: [{ role: "assistant", content: "x" }] }).success).toBe(false);
    const many = Array.from({ length: TEXT_LIMITS.messages.max + 1 }, () => ({ role: "user", content: "x" }));
    expect(GenerateParams.safeParse({ ...base, messages: many }).success).toBe(false);
    const long = [{ role: "user", content: "x".repeat(TEXT_LIMITS.messageChars + 1) }];
    expect(GenerateParams.safeParse({ ...base, messages: long }).success).toBe(false);
  });

  test("JSON output: a lower snake name and a schema of at most 16 KB", () => {
    const json = (name: string, schema: Record<string, unknown>) => ({
      ...base,
      output: { kind: "JSON", name, schema },
    });
    expect(GenerateParams.safeParse(json("plan_v1", { type: "object" })).success).toBe(true);
    expect(GenerateParams.safeParse(json("Plan", { type: "object" })).success).toBe(false);
    expect(GenerateParams.safeParse(json("a".repeat(65), { type: "object" })).success).toBe(false);
    const big = { type: "object", description: "x".repeat(TEXT_LIMITS.schemaBytes) };
    expect(GenerateParams.safeParse(json("plan", big)).success).toBe(false);
  });

  test("max_output_tokens 256–16 000; reasoning_effort only the named values", () => {
    expect(GenerateParams.safeParse({ ...base, max_output_tokens: 255 }).success).toBe(false);
    expect(GenerateParams.safeParse({ ...base, max_output_tokens: 16_001 }).success).toBe(false);
    expect(GenerateParams.safeParse({ ...base, reasoning_effort: "minimal" }).success).toBe(false);
    for (const effort of ["none", "low", "medium", "high", "xhigh", "max"])
      expect(GenerateParams.safeParse({ ...base, reasoning_effort: effort }).success, effort).toBe(true);
  });
});

describe("capabilities", () => {
  const luna = textModel("OPENAI", "gpt-6-luna");
  const mini = textModel("OPENAI", "gpt-5.4-mini");
  const terra = textModel("OPENAI", "gpt-6.1-terra");
  const sol = textModel("OPENAI", "gpt-6.2-sol");
  const fake = textModel("FAKE", "fake-schema");
  if (luna === undefined || mini === undefined || terra === undefined || sol === undefined || fake === undefined)
    throw new Error("dictionary changed");

  test("gpt-6-luna takes temperature / top_p only with effort none", () => {
    expect(knobProblems(luna, { reasoning_effort: "none", temperature: 0.2, top_p: 0.9 })).toEqual([]);
    expect(knobProblems(luna, { reasoning_effort: "low", temperature: 0.2 })).toHaveLength(1);
    expect(knobProblems(luna, { reasoning_effort: "high", top_p: 0.5 })).toHaveLength(1);
    // Without an effort the model's own default applies, which is not none.
    expect(knobProblems(luna, { temperature: 0.2 })).toHaveLength(1);
    expect(knobProblems(luna, { reasoning_effort: "low" })).toEqual([]);
  });

  test("unmeasured models allow no sampling knob; efforts follow each model page; the fake accepts all", () => {
    expect(knobProblems(mini, { reasoning_effort: "none", temperature: 0.2 })).toHaveLength(1);
    expect(knobProblems(mini, { reasoning_effort: "max" })).toHaveLength(1);
    expect(knobProblems(terra, { reasoning_effort: "low" })).toEqual([]);
    expect(knobProblems(terra, { reasoning_effort: "none", temperature: 0.2 })).toHaveLength(1);
    expect(knobProblems(sol, { reasoning_effort: "low" })).toEqual([]);
    expect(knobProblems(sol, { reasoning_effort: "none" })).toHaveLength(1);
    expect(knobProblems(fake, { reasoning_effort: "max", temperature: 1, top_p: 0.1 })).toEqual([]);
  });

  test("admission refuses with TEXT_PARAM_UNSUPPORTED, or TEXT_MODEL_UNKNOWN for a model outside the dictionary", () => {
    const params = { ...base, output: { kind: "TEXT" as const } };
    expect(codeOf(() => checkAdmission({ provider: "OPENAI", model: "gpt-6-luna" }, params))).toBeNull();
    expect(
      codeOf(() =>
        checkAdmission(
          { provider: "OPENAI", model: "gpt-6-luna" },
          { ...params, reasoning_effort: "low", temperature: 0 },
        ),
      ),
    ).toBe("TEXT_PARAM_UNSUPPORTED");
    expect(codeOf(() => checkAdmission({ provider: "OPENAI", model: "gpt-9" }, params))).toBe("TEXT_MODEL_UNKNOWN");
  });

  test("the dictionary: every provider has a model, model ids are unique", () => {
    for (const provider of TEXT_PROVIDER_ENTRIES) {
      expect(provider.models.length).toBeGreaterThan(0);
      expect(new Set(provider.models.map((m) => m.id)).size).toBe(provider.models.length);
    }
  });
});
