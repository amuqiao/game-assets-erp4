// The form of one opening of 新建生产: its parameters (`ParamsForm`), the server's check while typing (`validate_only`,
// 400 ms after the last change; the newest answer wins), and the submit under this opening's `Idempotency-Key`
// (ADR-0009 §3: a second click, or a retry after a lost answer, returns the same Job instead of making another). It
// opens with the URL's prefill, else this browser's draft of the type, else its last submitted parameters; every edit
// is kept as the draft, and a successful submit makes the parameters the last ones and drops the draft (ADR-0033). A type
// that buys images is refused (`IMAGE_PROVIDER_NOT_SET`) while the game has no image provider: the check says so and
// links to the setting (算子 ▸ 生图供应商, ADR-0019 §1).
import type { RJSFSchema } from "@rjsf/utils";
import { Link } from "@tanstack/react-router";
import { Alert, App, Button, Flex, Typography } from "antd";
import { useEffect, useRef, useState } from "react";
import { ApiError, errorTitle } from "../../api/client.ts";
import type { JobType } from "../../api/queries/games.ts";
import { type Job, useSubmitJob, validateJob } from "../../api/queries/jobs.ts";
import { ParamsForm } from "../../components/params-form/params-form.tsx";
import { RESERVED_PARAMS } from "../../dicts/index.ts";
import { EvidenceRefWidget, GradeRefWidget, ItemRefWidget } from "./ref-widgets.tsx";
import { discardDraft, rememberSubmitted, saveDraft, startingParams } from "./remembered.ts";

export const CHECK_DELAY_MS = 400;

type FieldErrors = NonNullable<ApiError["errors"]>;
type Check =
  | { readonly state: "idle" | "checking" | "ok" }
  | { readonly state: "failed"; readonly code: string; readonly title: string; readonly errors: FieldErrors };

/** The refusal of a type that buys images while the game has no provider (ADR-0019 §1). */
export const PROVIDER_NOT_SET = "IMAGE_PROVIDER_NOT_SET";

/** The check's refusal as a failed check: its code, title and field errors. */
const failedCheck = (error: unknown): Check => ({
  state: "failed",
  code: error instanceof ApiError ? error.code : "UNEXPECTED_RESPONSE",
  title: errorTitle(error),
  errors: error instanceof ApiError ? error.errors : [],
});

const REF_WIDGETS = { ITEM: ItemRefWidget, GRADE: GradeRefWidget, EVIDENCE: EvidenceRefWidget };

/** The titles of the `preference` values: the type's declared preferences, or those of the child type it runs. */
function preferenceTitles(jobType: JobType, all: readonly JobType[]): Record<string, Record<string, string>> {
  const declared =
    jobType.preferences ??
    jobType.child_types.map((child) => all.find((entry) => entry.type === child)?.preferences).find((p) => p != null);
  return declared ? { preference: Object.fromEntries(declared.allowed.map((p) => [p.id, p.title])) } : {};
}

/** A parameter's title: its schema title, else the platform's word for a reserved one, else its key. */
function paramTitle(jobType: JobType, key: string): string {
  const properties = jobType.params_schema.properties as Record<string, { title?: unknown }> | undefined;
  const title = properties?.[key]?.title;
  return typeof title === "string" ? title : (RESERVED_PARAMS[key] ?? key);
}

export function ProductionForm({
  gameId,
  jobType,
  all,
  prefill,
  toFill,
  onSubmitted,
}: {
  readonly gameId: string;
  readonly jobType: JobType;
  readonly all: readonly JobType[];
  /** The parameters of a preset or a Job (以此参数再生产), when the URL names one. */
  readonly prefill: Record<string, unknown> | undefined;
  readonly toFill: readonly string[];
  readonly onSubmitted: (job: Job) => void;
}) {
  const { message } = App.useApp();
  const [start] = useState(() => startingParams(gameId, jobType.type, prefill));
  const [source, setSource] = useState(start.source);
  const [params, setParams] = useState<Record<string, unknown>>(start.params);
  // A filled form is checked at once, not only after the first edit.
  const [dirty, setDirty] = useState(start.source !== "blank");
  const [check, setCheck] = useState<Check>({ state: "idle" });
  // Until the user edits a field or submits, a prefilled form's check does not flag the fields it left empty.
  const [touched, setTouched] = useState(false);
  // One key per opening of the form (ADR-0009 §3).
  const [key] = useState(() => crypto.randomUUID());
  const submit = useSubmitJob(gameId);
  const sequence = useRef(0);

  useEffect(() => {
    for (const what of start.discarded)
      void message.warning(`本机保存的「${jobType.title}」${what === "draft" ? "草稿" : "上次参数"}已损坏，已丢弃`);
  }, [start, jobType.title, message]);

  useEffect(() => {
    if (!dirty) return;
    const mine = ++sequence.current;
    const timer = setTimeout(() => {
      setCheck({ state: "checking" });
      validateJob(gameId, { type: jobType.type, params }).then(
        () => mine === sequence.current && setCheck({ state: "ok" }),
        (error: unknown) => {
          if (mine !== sequence.current) return;
          setCheck(failedCheck(error));
        },
      );
    }, CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [dirty, gameId, jobType.type, params]);

  // A second click before the first answer re-renders the form must not send again (the key would make the server
  // replay the same Job, but one click is one request).
  const inFlight = useRef(false);
  const send = (formData: Record<string, unknown>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setTouched(true);
    submit.mutate(
      { submission: { type: jobType.type, params: formData }, key },
      {
        onSettled: () => {
          inFlight.current = false;
        },
        onSuccess: (job) => {
          rememberSubmitted(gameId, jobType.type, formData);
          onSubmitted(job);
        },
        onError: (error) => {
          if (error instanceof ApiError && (error.errors.length > 0 || error.code === PROVIDER_NOT_SET))
            setCheck(failedCheck(error));
          void message.error(errorTitle(error));
        },
      },
    );
  };

  const allFieldErrors = check.state === "failed" ? check.errors : [];
  const fieldErrors = touched ? allFieldErrors : allFieldErrors.filter((e) => !isEmptyAt(params, e.pointer));
  // A problem that points at no parameter (a deleted input, a pending ladder) shows above the submit row.
  const general =
    check.state === "failed" && !allFieldErrors.some((e) => e.pointer.startsWith("/params")) ? check : null;
  const flagged = check.state === "failed" && (general !== null || fieldErrors.length > 0);
  return (
    <Flex vertical gap="middle">
      <Typography.Paragraph type="secondary" style={{ margin: 0 }}>
        {jobType.description}
      </Typography.Paragraph>
      {source === "draft" ? (
        <Flex align="center" gap="small">
          <Typography.Text type="secondary">已恢复上次未提交的草稿</Typography.Text>
          <Button
            type="link"
            size="small"
            style={{ padding: 0 }}
            onClick={() => {
              discardDraft(gameId, jobType.type);
              // An answer to a check of the draft must not land on the fields any more.
              sequence.current += 1;
              setParams(start.last ?? {});
              setSource(start.last === undefined ? "blank" : "last");
              setDirty(start.last !== undefined);
              setCheck({ state: "idle" });
            }}
          >
            丢弃草稿
          </Button>
        </Flex>
      ) : source === "last" ? (
        <Typography.Text type="secondary">已填入上次提交的参数</Typography.Text>
      ) : null}
      {toFill.length === 0 ? null : (
        <Alert
          type="info"
          showIcon
          title={`这个预设留给你填写：${toFill.map((key) => paramTitle(jobType, key)).join("、")}`}
        />
      )}
      <ParamsForm
        schema={jobType.params_schema as RJSFSchema}
        formData={params}
        onChange={(next, edited) => {
          setParams(next);
          if (!edited) return;
          setTouched(true);
          setDirty(true);
          saveDraft(gameId, jobType.type, next);
        }}
        onSubmit={send}
        serverErrors={fieldErrors}
        refWidgets={REF_WIDGETS}
        enumTitles={preferenceTitles(jobType, all)}
        paramTitles={RESERVED_PARAMS}
        disabled={submit.isPending}
      >
        <Flex vertical gap="small">
          {general === null ? null : general.code === PROVIDER_NOT_SET ? (
            <Alert
              type="warning"
              showIcon
              title={general.title}
              description={
                <span>
                  这个 Job 会买图，先给本游戏选好生图供应商：
                  <Link to="/games/$gameId/operators" params={{ gameId }} hash="image-provider">
                    去设置生图供应商
                  </Link>
                </span>
              }
            />
          ) : (
            <Alert type="error" showIcon title={general.title} />
          )}
          <Flex align="center" gap="middle">
            <Button type="primary" htmlType="submit" loading={submit.isPending}>
              立即生产
            </Button>
            <Typography.Text type="secondary">
              {check.state === "checking"
                ? "正在检查参数…"
                : check.state === "ok"
                  ? "参数检查通过"
                  : flagged
                    ? "参数有问题，见标出的字段"
                    : "⌘/Ctrl + Enter 提交"}
            </Typography.Text>
          </Flex>
        </Flex>
      </ParamsForm>
    </Flex>
  );
}

/** Whether the parameter a `/params/...` pointer names is still empty in `params` (absent, blank text, empty list). */
function isEmptyAt(params: Record<string, unknown>, pointer: string): boolean {
  if (!pointer.startsWith("/params/")) return false;
  let value: unknown = params;
  for (const key of pointer.slice("/params/".length).split("/")) {
    if (value === null || typeof value !== "object") return true;
    value = (value as Record<string, unknown>)[key.replace(/~1/g, "/").replace(/~0/g, "~")];
  }
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
}
