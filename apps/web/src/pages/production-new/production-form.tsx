// The form of one opening of 新建生产: its parameters (`ParamsForm`), the server's check while typing (`validate_only`,
// 400 ms after the last change; the newest answer wins), and the submit under this opening's `Idempotency-Key`
// (ADR-0009 §3: a second click, or a retry after a lost answer, returns the same Job instead of making another).
import type { RJSFSchema } from "@rjsf/utils";
import { Alert, App, Button, Flex, Typography } from "antd";
import { useEffect, useRef, useState } from "react";
import { ApiError, errorTitle } from "../../api/client.ts";
import type { JobType } from "../../api/queries/games.ts";
import { type Job, useSubmitJob, validateJob } from "../../api/queries/jobs.ts";
import { ParamsForm } from "../../components/params-form/params-form.tsx";
import { RESERVED_PARAMS } from "../../dicts/index.ts";
import { GradeRefWidget, ItemRefWidget } from "./ref-widgets.tsx";

export const CHECK_DELAY_MS = 400;

type FieldErrors = NonNullable<ApiError["errors"]>;
type Check =
  | { readonly state: "idle" | "checking" | "ok" }
  | { readonly state: "failed"; readonly title: string; readonly errors: FieldErrors };

const REF_WIDGETS = { ITEM: ItemRefWidget, GRADE: GradeRefWidget };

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
  initial,
  prefilled,
  toFill,
  onSubmitted,
}: {
  readonly gameId: string;
  readonly jobType: JobType;
  readonly all: readonly JobType[];
  readonly initial: Record<string, unknown>;
  /** A preset or a Job filled the form: it is checked at once, not only after the first edit. */
  readonly prefilled: boolean;
  readonly toFill: readonly string[];
  readonly onSubmitted: (job: Job) => void;
}) {
  const { message } = App.useApp();
  const [params, setParams] = useState<Record<string, unknown>>(initial);
  const [dirty, setDirty] = useState(prefilled);
  const [check, setCheck] = useState<Check>({ state: "idle" });
  // One key per opening of the form (ADR-0009 §3).
  const [key] = useState(() => crypto.randomUUID());
  const submit = useSubmitJob(gameId);
  const sequence = useRef(0);

  useEffect(() => {
    if (!dirty) return;
    const mine = ++sequence.current;
    const timer = setTimeout(() => {
      setCheck({ state: "checking" });
      validateJob(gameId, { type: jobType.type, params }).then(
        () => mine === sequence.current && setCheck({ state: "ok" }),
        (error: unknown) => {
          if (mine !== sequence.current) return;
          setCheck({
            state: "failed",
            title: errorTitle(error),
            errors: error instanceof ApiError ? error.errors : [],
          });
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
    submit.mutate(
      { submission: { type: jobType.type, params: formData }, key },
      {
        onSettled: () => {
          inFlight.current = false;
        },
        onSuccess: onSubmitted,
        onError: (error) => {
          if (error instanceof ApiError && error.errors.length > 0)
            setCheck({ state: "failed", title: error.title, errors: error.errors });
          void message.error(errorTitle(error));
        },
      },
    );
  };

  const fieldErrors = check.state === "failed" ? check.errors : [];
  // A problem that points at no parameter (a deleted input, a pending ladder) shows above the submit row.
  const general = check.state === "failed" && !fieldErrors.some((e) => e.pointer.startsWith("/params")) ? check : null;
  return (
    <Flex vertical gap="middle">
      <Typography.Paragraph type="secondary" style={{ margin: 0 }}>
        {jobType.description}
      </Typography.Paragraph>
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
          if (edited) setDirty(true);
        }}
        onSubmit={send}
        serverErrors={fieldErrors}
        refWidgets={REF_WIDGETS}
        enumTitles={preferenceTitles(jobType, all)}
        paramTitles={RESERVED_PARAMS}
        disabled={submit.isPending}
      >
        <Flex vertical gap="small">
          {general ? <Alert type="error" showIcon title={general.title} /> : null}
          <Flex align="center" gap="middle">
            <Button type="primary" htmlType="submit" loading={submit.isPending}>
              立即生产
            </Button>
            <Typography.Text type="secondary">
              {check.state === "checking"
                ? "正在检查参数…"
                : check.state === "ok"
                  ? "参数检查通过"
                  : check.state === "failed"
                    ? "参数有问题，见标出的字段"
                    : "⌘/Ctrl + Enter 提交"}
            </Typography.Text>
          </Flex>
        </Flex>
      </ParamsForm>
    </Flex>
  );
}
