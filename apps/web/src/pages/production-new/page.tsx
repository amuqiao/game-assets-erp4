// 新建生产 (ADR-0036 §2; list-page header, the body split into choices on the left and the parameter form on the right):
// pick a product, then one of the Job types that make it (directly, or through the child type a batch or composite
// runs) or one of their presets; the form is the type's parameter schema (`ParamsForm`), prefilled from the preset (its
// `fill` keys left to the user), from a Job (以此参数再生产) or with a piece of evidence in the type's evidence parameter
// (用它重选, from a Job's candidates); without any it starts from this browser's draft of
// the type, else from the parameters last submitted for it (ADR-0033). While typing, the server checks the parameters
// (`validate_only`, 400 ms after the last change) and its field errors land on the fields. Submitting sends the form's
// `Idempotency-Key` (one per opening of the form, so a second click cannot submit twice) and opens the new Job in
// 生产记录. 执行方式 can instead make it a schedule (once, repeating, on a stock condition; ADR-0033, ADR-0017): once
// created, 定时生产 opens with the new schedule's drawer (its next due time is the server's, the truth after saving).
// With `schedule` in the URL (定时详情's 修改, ADR-0036 §2 「与新建同一表单」) the page is that schedule's form: its Job type
// and parameters, its rule; the choices on the left are not shown (the schedule keeps its Job type), saving replaces it
// (S6) and returns to its drawer.

import type { RJSFSchema } from "@rjsf/utils";
import { getRouteApi } from "@tanstack/react-router";
import { Alert, Card, Empty, Flex, Result, Segmented, Skeleton, Typography, theme } from "antd";
import type { ReactNode } from "react";
import { errorTitle } from "../../api/client.ts";
import {
  type JobType,
  type Preset,
  type Product,
  useJobTypes,
  usePresets,
  useProducts,
} from "../../api/queries/games.ts";
import { useItem } from "../../api/queries/items.ts";
import { useJob } from "../../api/queries/jobs.ts";
import { type Schedule, useSchedule } from "../../api/queries/schedules.ts";
import { ProductIcon } from "../../components/item/item-thumb.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { evidenceParam } from "../../components/params-form/params-form.tsx";
import { StatusTag } from "../../components/status-tag.tsx";
import { OUTPUT_MARKS } from "../../dicts/index.ts";
import { actionParams, itemAction } from "../../lib/item-action.ts";
import { ProductionForm } from "./production-form.tsx";
import type { NewProductionSearch } from "./search.ts";

const route = getRouteApi("/games/$gameId/production/new");

/** Whether `jobType` can be submitted here and makes `productId`, itself or through a child type. */
export function makes(jobType: JobType, productId: string, all: readonly JobType[]): boolean {
  if (jobType.visibility !== "PUBLIC" || jobType.kind === "OBJECT_ACTION") return false;
  if (jobType.product_id === productId) return true;
  return jobType.child_types.some((child) => all.find((entry) => entry.type === child)?.product_id === productId);
}

/** The product a Job type makes, itself or through its first child type that makes one. */
const productMadeBy = (jobType: JobType | undefined, all: readonly JobType[]): string | undefined =>
  jobType?.product_id ??
  jobType?.child_types.map((child) => all.find((entry) => entry.type === child)?.product_id).find((id) => id != null) ??
  undefined;

function Choice({
  active,
  title,
  description,
  mark,
  onClick,
}: {
  readonly active: boolean;
  readonly title: string;
  readonly description: string;
  readonly mark?: ReactNode;
  readonly onClick: () => void;
}) {
  const { token } = theme.useToken();
  return (
    <Card
      size="small"
      hoverable
      tabIndex={0}
      aria-pressed={active}
      onClick={onClick}
      onKeyDown={(event) => event.key === "Enter" && onClick()}
      style={active ? { borderColor: token.colorPrimary, boxShadow: `0 0 0 1px ${token.colorPrimary}` } : {}}
    >
      <Flex vertical gap={2}>
        <Flex gap={4} align="center">
          <Typography.Text strong>{title}</Typography.Text>
          {mark}
        </Flex>
        <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
          {description}
        </Typography.Text>
      </Flex>
    </Card>
  );
}

export function NewProductionPage() {
  const { gameId } = route.useParams();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const products = useProducts(gameId);
  const jobTypes = useJobTypes(gameId);
  const presets = usePresets(gameId);
  const origin = useItem(gameId, search.from_item);
  const fromJob = useJob(gameId, search.from_job);
  const editing = useSchedule(gameId, search.schedule);

  const loading = products.isPending || jobTypes.isPending || presets.isPending;
  const failed = origin.error ?? products.error ?? jobTypes.error ?? presets.error ?? fromJob.error ?? editing.error;
  if (failed) return <Alert type="error" showIcon title={errorTitle(failed)} style={{ margin: 16 }} />;
  if (loading || products.data === undefined || jobTypes.data === undefined || presets.data === undefined)
    return <Skeleton active style={{ padding: 16 }} paragraph={{ rows: 10 }} />;
  if (
    (search.from_item !== undefined && origin.isPending) ||
    (search.from_job !== undefined && fromJob.isPending) ||
    (search.schedule !== undefined && editing.isPending)
  )
    return <Skeleton active style={{ padding: 16 }} paragraph={{ rows: 10 }} />;
  const schedule = editing.data;
  if (schedule !== undefined && !schedule.actions.edit.allowed)
    return <Result status="warning" title={`「${schedule.name}」不能修改`} subTitle={schedule.actions.edit.reason} />;

  const all = jobTypes.data.items;
  const active = products.data.items.filter((p) => p.pending === null);
  const preset = presets.data.items.find((p) => p.key === search.preset);
  const typeKey = schedule?.job.type ?? search.type ?? preset?.job_type ?? fromJob.data?.type;
  const jobType = all.find((entry) => entry.type === typeKey);
  const product: Product | undefined =
    active.find((p) => p.id === (search.product ?? productMadeBy(jobType, all))) ?? active[0];
  if (product === undefined) return <Result status="404" title="这个游戏还没有产品" />;
  if (search.preset !== undefined && preset === undefined)
    return <Result status="404" title={`没有预设「${search.preset}」`} />;
  if (typeKey !== undefined && (jobType === undefined || !makes(jobType, product.id, all)))
    return <Result status="404" title={`「${jobType?.title ?? typeKey}」不能在这里新建`} />;
  const reselect =
    search.evidence === undefined || jobType === undefined
      ? undefined
      : evidenceParam(jobType.params_schema as RJSFSchema, search.evidence);
  if (search.evidence !== undefined && (jobType === undefined || reselect === null))
    return <Result status="404" title={`「${jobType?.title ?? "未选 Job 类型"}」不能凭证据重选`} />;

  const action = jobType && itemAction(jobType);
  const derived =
    action && origin.data && action.product === origin.data.product_id ? actionParams(action, origin.data) : null;
  if (search.from_item && !derived) return <Result status="warning" title="原料不存在或来源不完整，无法发起生产" />;
  const types = all.filter((entry) => makes(entry, product.id, all));
  const typePresets = presets.data.items.filter((p) => types.some((t) => t.type === p.job_type));
  const go = (next: NewProductionSearch) => void navigate({ search: next, replace: true });
  const openSchedule = (saved: Schedule) =>
    void navigate({ to: "/games/$gameId/schedules", params: { gameId }, search: { open: `schedule:${saved.id}` } });
  const choosePreset = (p: Preset) => go({ product: product.id, type: p.job_type, preset: p.key });

  return (
    <PageContainer title={schedule === undefined ? "新建生产" : "修改定时生产"}>
      <Flex gap="large" align="flex-start" wrap>
        {schedule === undefined ? (
          <Flex vertical gap="middle" style={{ width: 320, flex: "none" }}>
            <section aria-label="产品">
              <Typography.Title level={5}>产品</Typography.Title>
              <Segmented<string>
                vertical
                block
                value={product.id}
                options={active.map((p) => ({
                  value: p.id,
                  label: (
                    <Flex gap={6} align="center">
                      <ProductIcon product={p} />
                      {p.title}
                    </Flex>
                  ),
                }))}
                onChange={(id) => go({ product: id })}
              />
            </section>
            <section aria-label="Job 类型">
              <Typography.Title level={5}>Job 类型</Typography.Title>
              {types.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`没有能产出${product.title}的 Job 类型`} />
              ) : (
                <Flex vertical gap="small">
                  {types.map((entry) => (
                    <Choice
                      key={entry.type}
                      active={entry.type === jobType?.type && preset === undefined}
                      title={entry.title}
                      description={entry.description}
                      mark={
                        <Typography.Text type="secondary" code style={{ fontSize: 12 }}>
                          {entry.type}
                        </Typography.Text>
                      }
                      onClick={() => go({ product: product.id, type: entry.type })}
                    />
                  ))}
                </Flex>
              )}
            </section>
            {typePresets.length === 0 ? null : (
              <section aria-label="预设">
                <Typography.Title level={5}>预设</Typography.Title>
                <Flex vertical gap="small">
                  {typePresets.map((p) => (
                    <Choice
                      key={p.key}
                      active={p.key === preset?.key}
                      title={p.title}
                      description={p.description}
                      onClick={() => choosePreset(p)}
                    />
                  ))}
                </Flex>
              </section>
            )}
          </Flex>
        ) : null}
        <div style={{ flex: 1, minWidth: 360 }}>
          {jobType === undefined ? (
            <Card>
              <Empty description="先在左边选一个 Job 类型或预设" />
            </Card>
          ) : (
            <Card
              title={
                <Flex gap="small" align="center">
                  <span>{schedule === undefined ? jobType.title : `${schedule.name} · ${jobType.title}`}</span>
                  {preset ? (
                    <StatusTag tone={OUTPUT_MARKS.fromPreset.tone}>
                      {OUTPUT_MARKS.fromPreset.title}「{preset.title}」
                    </StatusTag>
                  ) : null}
                </Flex>
              }
            >
              <ProductionForm
                key={`${search.from_item ?? ""}:${jobType.type}:${preset?.key ?? ""}:${fromJob.data?.id ?? ""}:${search.evidence ?? ""}:${schedule?.id ?? ""}`}
                gameId={gameId}
                jobType={jobType}
                all={all}
                prefill={
                  derived ?? schedule?.job.params ?? preset?.params ?? fromJob.data?.params ?? reselect ?? undefined
                }
                toFill={preset?.fill ?? []}
                products={active}
                productId={product.id}
                onScheduled={openSchedule}
                editing={schedule}
                onSubmitted={(job) =>
                  void navigate({ to: "/games/$gameId/jobs", params: { gameId }, search: { open: `job:${job.id}` } })
                }
              />
            </Card>
          )}
        </div>
      </Flex>
    </PageContainer>
  );
}
