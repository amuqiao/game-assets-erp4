// The form of one opening of 新建生产: its parameters (`ParamsForm`), the server's check while typing (`validate_only`,
// 400 ms after the last change; the newest answer wins), and the submit under this opening's `Idempotency-Key`
// (ADR-0009 §3: a second click, or a retry after a lost answer, returns the same Job instead of making another). It
// opens with the URL's prefill, else this browser's draft of the type, else its last submitted parameters; every edit
// is kept as the draft, and a successful submit makes the parameters the last ones and drops the draft (ADR-0033). A type
// that buys images is refused (`IMAGE_PROVIDER_NOT_SET`) while the game has no image provider: the check says so and
// links to the setting (算子 ▸ 生图供应商, ADR-0019 §1).
// 执行方式 (ADR-0033, ADR-0017): besides 「立即」 the same parameters can become a schedule — once, repeating or on the
// stock condition (`ScheduleRuleEditor`). Then the check while typing is `POST /schedules?validate_only=true` with the
// whole schedule (its `/job/params/...` errors land on the fields, rule and condition problems above the submit row), and
// submitting creates the schedule (no idempotency key: one click sends once). With `editing` (定时详情's 修改) the form
// opens with that schedule's parameters and rule, offers no 立即, checks and saves with S6 (`PUT`, whole replacement)
// and keeps no draft (the type's draft belongs to new productions).
import type { RJSFSchema } from "@rjsf/utils";
import { Link, useBlocker } from "@tanstack/react-router";
import { Alert, App, Button, Flex, Modal, Typography } from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, errorTitle } from "../../api/client.ts";
import { useAudioSettings } from "../../api/queries/audio.ts";
import type { JobType, Product } from "../../api/queries/games.ts";
import { useGradeLadder } from "../../api/queries/items.ts";
import { type Job, useSubmitJob, validateJob } from "../../api/queries/jobs.ts";
import { type Schedule, useCreateSchedule, useReplaceSchedule, validateSchedule } from "../../api/queries/schedules.ts";
import { ModelRenderWidget } from "../../app/model-render-widget.tsx";
import { EvidenceRefWidget, GradeRefWidget, ItemRefWidget } from "../../app/param-ref-widgets.tsx";
import { ParamsForm, paramsPath, withDeclaredDefaults } from "../../components/params-form/params-form.tsx";
import { asSchema } from "../../components/params-form/schema-ui.ts";
import { ScheduleRuleEditor } from "../../components/schedule/schedule-rule-editor.tsx";
import { RESERVED_PARAMS } from "../../dicts/index.ts";
import {
  AUDIO_GENERATE_TYPE,
  filledUnsupported,
  modelOf,
  unsupportedParams,
  withoutProperties,
} from "../../lib/audio-capabilities.ts";
import { browserTimezone } from "../../lib/cron.ts";
import { type Execution, executionOf, initialExecution, scheduleInputOf } from "../../lib/schedule-rule.ts";
import { CreativeUsage, creativeTexts } from "./creative-usage.tsx";
import { ProductionPreview } from "./draft-preview.tsx";
import { usePreflight } from "./preflight.tsx";
import { discardDraft, rememberSubmitted, saveDraft, startingParams } from "./remembered.ts";

export const CHECK_DELAY_MS = 400;

type FieldErrors = NonNullable<ApiError["errors"]>;
type Check =
  | { readonly state: "idle" | "checking" | "ok" }
  | { readonly state: "failed"; readonly code: string; readonly title: string; readonly errors: FieldErrors };

/** The refusal of a type that buys images while the game has no provider (ADR-0019 §1). */
export const PROVIDER_NOT_SET = "IMAGE_PROVIDER_NOT_SET";

const JOB_PARAMS = "/job/params";

/**
 * The check's refusal as a failed check: its code, title and field errors. A schedule's errors point into its Job
 * (`/job/params/...`); they are moved onto the form's own `/params/...`.
 */
const failedCheck = (error: unknown): Check => ({
  state: "failed",
  code: error instanceof ApiError ? error.code : "UNEXPECTED_RESPONSE",
  title: errorTitle(error),
  errors: (error instanceof ApiError ? error.errors : []).map((e) =>
    e.pointer === JOB_PARAMS || e.pointer.startsWith(`${JOB_PARAMS}/`) ? { ...e, pointer: e.pointer.slice(4) } : e,
  ),
});

/** A schedule not complete enough to check (no time picked…): what is missing, shown before the server is asked. */
const INCOMPLETE = "INCOMPLETE";
const incomplete = (title: string): Check => ({ state: "failed", code: INCOMPLETE, title, errors: [] });

const REF_WIDGETS = {
  MODEL_RENDER: ModelRenderWidget,
  ITEM: ItemRefWidget,
  GRADE: GradeRefWidget,
  IMAGE_EVIDENCE: EvidenceRefWidget,
};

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
  initialOverrides,
  onParams,
  toFill,
  products,
  productId,
  onSubmitted,
  onScheduled,
  editing,
}: {
  readonly gameId: string;
  readonly jobType: JobType;
  readonly all: readonly JobType[];
  /** The parameters of a preset or a Job (以此参数再生产), when the URL names one. */
  readonly prefill: Record<string, unknown> | undefined;
  readonly initialOverrides?: Record<string, unknown> | undefined;
  readonly onParams?: (params: Record<string, unknown>, initial: Record<string, unknown>) => void;
  readonly toFill: readonly string[];
  /** The products a stock condition can watch, and the one being made (the condition's default). */
  readonly products: readonly Product[];
  readonly productId: string;
  readonly onSubmitted: (job: Job) => void;
  readonly onScheduled: (schedule: Schedule) => void;
  /** The schedule being changed (修改); its Job's parameters come as `prefill`. */
  readonly editing?: Schedule | undefined;
}) {
  const { message } = App.useApp();
  const changed = useRef(false);
  const completed = useRef(false);
  const blocker = useBlocker({
    shouldBlockFn: () => changed.current && !completed.current,
    enableBeforeUnload: () => changed.current && !completed.current,
    withResolver: true,
  });
  const [previewSeed] = useState(() => crypto.getRandomValues(new Uint32Array(1))[0]);
  const schema = useMemo(() => {
    const base = jobType.params_schema as RJSFSchema;
    const seed = base.properties?.seed;
    if (
      jobType.kind !== "BATCH" ||
      jobType.production_method?.batch_type !== jobType.type ||
      !base.required?.includes("seed") ||
      !seed ||
      typeof seed !== "object" ||
      seed.default !== undefined
    )
      return base;
    return { ...base, properties: { ...base.properties, seed: { ...seed, default: previewSeed } } };
  }, [jobType, previewSeed]);
  const preflightConfig = jobType.params_schema["x-preflight"];
  const seedEnabled = preflightConfig !== undefined && schema.properties?.seed !== undefined;
  const [start] = useState(() => startingParams(gameId, jobType.type, prefill));
  const [source, setSource] = useState(start.source);
  const defaults = (values: Record<string, unknown>) =>
    withDeclaredDefaults(schema, { ...values, ...initialOverrides });
  const [params, setParams] = useState(() => defaults(start.params));
  const [initialParams] = useState(params);
  useEffect(() => onParams?.(params, initialParams), [onParams, params, initialParams]);
  const texts = creativeTexts(jobType, params);
  const effective = (values: Record<string, unknown>) =>
    seedEnabled && values.seed === undefined ? { ...values, seed: previewSeed } : values;
  const preflight = usePreflight(gameId, preflightConfig, effective(params), schema);
  // A filled form is checked at once, not only after the first edit.
  const [dirty, setDirty] = useState(start.source !== "blank" || initialOverrides !== undefined);
  const [check, setCheck] = useState<Check>({ state: "idle" });
  // Until the user edits a field or submits, a prefilled form's check does not flag the fields it left empty.
  const [touched, setTouched] = useState(false);
  // One key per opening of the form (ADR-0009 §3).
  const [key] = useState(() => crypto.randomUUID());
  const submit = useSubmitJob(gameId);
  const create = useCreateSchedule(gameId);
  const replace = useReplaceSchedule(gameId);
  const [execution, setExecution] = useState<Execution>(() =>
    editing === undefined
      ? initialExecution(jobType.title, browserTimezone(), productId)
      : executionOf(editing, browserTimezone(), productId),
  );
  const scheduled = execution.mode !== "now";
  const ladder = useGradeLadder(gameId, execution.mode === "condition" ? execution.condition.product_id : undefined);
  const sequence = useRef(0);
  // A Job that buys audio shows only what the model it will use can take (ADR-0042 §7).
  const buysAudio = jobType.child_types.includes(AUDIO_GENERATE_TYPE) && schema.properties?.type !== undefined;
  const audioSettings = useAudioSettings(gameId, buysAudio);
  const audioModel = buysAudio && audioSettings.data ? modelOf(audioSettings.data.settings, params) : undefined;
  const hidden = useMemo(
    () => (audioModel === undefined ? [] : unsupportedParams(audioModel.capabilities)),
    [audioModel],
  );
  const shownSchema = useMemo(() => withoutProperties(schema, hidden), [schema, hidden]);
  const unsupportedFilled = filledUnsupported(params, hidden);

  useEffect(() => {
    for (const what of start.discarded)
      void message.warning(`本机保存的「${jobType.title}」${what === "draft" ? "草稿" : "上次参数"}已损坏，已丢弃`);
  }, [start, jobType.title, message]);

  useEffect(() => {
    if (!dirty) return;
    const mine = ++sequence.current;
    const timer = setTimeout(() => {
      let request: Promise<void>;
      if (execution.mode === "now") request = validateJob(gameId, { type: jobType.type, params });
      else {
        const built = scheduleInputOf(execution, { type: jobType.type, params });
        if ("problem" in built) return setCheck(incomplete(built.problem));
        request = validateSchedule(gameId, built.input, editing?.id);
      }
      setCheck({ state: "checking" });
      request.then(
        () => mine === sequence.current && setCheck({ state: "ok" }),
        (error: unknown) => {
          if (mine !== sequence.current) return;
          setCheck(failedCheck(error));
        },
      );
    }, CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [dirty, gameId, jobType.type, params, execution, editing?.id]);

  // A second click before the first answer re-renders the form must not send again (the key would make the server
  // replay the same Job, but one click is one request).
  const inFlight = useRef(false);
  const send = (formData: Record<string, unknown>) => {
    if (inFlight.current || preflight.blocked) return;
    const submitted = effective(formData);
    if (preflight.matches && !preflight.matches(submitted)) {
      setParams(formData);
      return;
    }
    formData = submitted;
    setTouched(true);
    if (scheduled) {
      const built = scheduleInputOf(execution, { type: jobType.type, params: formData });
      if ("problem" in built) {
        setCheck(incomplete(built.problem));
        return;
      }
      inFlight.current = true;
      const handlers = {
        onSettled: () => {
          inFlight.current = false;
        },
        onSuccess: (schedule: Schedule) => {
          completed.current = true;
          if (editing === undefined) rememberSubmitted(gameId, jobType.type, formData);
          onScheduled(schedule);
        },
        onError: (error: unknown) => {
          setCheck(failedCheck(error));
          void message.error(errorTitle(error));
        },
      };
      if (editing === undefined) create.mutate(built.input, handlers);
      else replace.mutate({ scheduleId: editing.id, input: built.input }, handlers);
      return;
    }
    inFlight.current = true;
    submit.mutate(
      { submission: { type: jobType.type, params: formData }, key },
      {
        onSettled: () => {
          inFlight.current = false;
        },
        onSuccess: (job) => {
          completed.current = true;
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

  const allFieldErrors = check.state === "failed" ? check.errors.filter((e) => e.pointer.startsWith("/params")) : [];
  // Derived inputs such as the source of an uploaded PNG have no editable field to annotate.
  const hiddenErrors = allFieldErrors.filter((e) => {
    const name = paramsPath(e.pointer)?.[0];
    return name !== undefined && asSchema(shownSchema.properties?.[name])?.readOnly === true;
  });
  const fieldErrors = allFieldErrors.filter(
    (e) => !hiddenErrors.includes(e) && (touched || !isEmptyAt(params, e.pointer)),
  );
  const missing = check.state === "failed" && check.code === INCOMPLETE ? check.title : null;
  const general =
    check.state === "failed" && missing === null
      ? allFieldErrors.length === 0
        ? check
        : hiddenErrors.length > 0
          ? { ...check, errors: hiddenErrors }
          : null
      : null;
  const pending = submit.isPending || create.isPending || replace.isPending;
  const flagged = check.state === "failed" && (general !== null || fieldErrors.length > 0);
  return (
    <Flex vertical gap="middle">
      <Modal
        destroyOnHidden
        open={blocker.status === "blocked"}
        title="离开当前配置？"
        okText="确认离开"
        cancelText="继续配置"
        onOk={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      >
        {editing
          ? "尚未保存的定时规则和参数将不会生效。"
          : "离开后需要重新选择执行计划，已保存的本机参数草稿仍可恢复。"}
      </Modal>
      <Typography.Paragraph
        type="secondary"
        ellipsis={{ rows: 3, expandable: true, symbol: "展开说明" }}
        style={{ margin: 0 }}
      >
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
              setParams(defaults(start.last ?? {}));
              setSource(start.last === undefined ? "blank" : "last");
              setDirty(start.last !== undefined || initialOverrides !== undefined);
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
      {unsupportedFilled.length === 0 ? null : (
        <Alert
          type="warning"
          showIcon
          title={`所选模型（${audioModel?.title ?? ""}）不支持已填的：${unsupportedFilled.map((key) => paramTitle(jobType, key)).join("、")}`}
          description="这些项不显示、也不会被悄悄丢掉：提交会被拒绝。换回支持的模型，或清除它们。"
          action={
            <Button
              size="small"
              onClick={() => {
                const next = Object.fromEntries(
                  Object.entries(params).filter(([key]) => !unsupportedFilled.includes(key)),
                );
                setParams(next);
                changed.current = true;
                setTouched(true);
                setDirty(true);
                if (editing === undefined) saveDraft(gameId, jobType.type, next);
              }}
            >
              清除这些项
            </Button>
          }
        />
      )}
      <Flex align="start" gap="large" wrap>
        <div style={{ flex: 1, minWidth: 250 }}>
          <ParamsForm
            key={source}
            schema={shownSchema}
            formData={params}
            onChange={(next, edited) => {
              setParams(next);
              if (!edited) return;
              changed.current = true;
              setTouched(true);
              setDirty(true);
              if (editing === undefined) saveDraft(gameId, jobType.type, next);
            }}
            onSubmit={send}
            serverErrors={fieldErrors}
            refWidgets={REF_WIDGETS}
            enumTitles={preferenceTitles(jobType, all)}
            paramTitles={RESERVED_PARAMS}
            disabled={pending}
          >
            <Flex vertical gap="small">
              <ScheduleRuleEditor
                value={execution}
                disabled={pending}
                scheduleOnly={editing !== undefined}
                products={products.map((p) => ({ id: p.id, title: p.title }))}
                grades={(ladder.data?.grades ?? []).map((g) => ({ id: g.id, title: g.title }))}
                onChange={(next) => {
                  setExecution(next);
                  changed.current = true;
                  // Switching to a schedule checks it at once; edits of a schedule are edits of what is checked.
                  if (next.mode !== "now" || execution.mode !== "now") setDirty(true);
                }}
              />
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
                <Alert
                  type="error"
                  showIcon
                  title={general.title}
                  description={
                    general.errors.length === 0 ? undefined : general.errors.map((e) => e.message).join("；")
                  }
                />
              )}
              {preflight.view}
              {texts === null ? null : <CreativeUsage gameId={gameId} texts={texts} />}
              <Flex align="center" gap="middle">
                <Button type="primary" htmlType="submit" disabled={preflight.blocked} loading={pending}>
                  {editing !== undefined ? "保存修改" : scheduled ? "创建定时" : "立即生产"}
                </Button>
                <Typography.Text type="secondary">
                  {check.state === "checking"
                    ? scheduled
                      ? "正在检查定时…"
                      : "正在检查参数…"
                    : check.state === "ok"
                      ? scheduled
                        ? "定时检查通过"
                        : "参数检查通过"
                      : missing !== null
                        ? `还需${missing}`
                        : fieldErrors.length > 0
                          ? "参数有问题，见标出的字段"
                          : flagged
                            ? "检查未通过，见上方说明"
                            : "⌘/Ctrl + Enter 提交"}
                </Typography.Text>
              </Flex>
            </Flex>
          </ParamsForm>
        </div>
        <ProductionPreview gameId={gameId} productId={productId} schema={shownSchema} params={params} />
      </Flex>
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
