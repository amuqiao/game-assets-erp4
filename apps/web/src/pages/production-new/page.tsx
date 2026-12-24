// 产品目录和方式选择共用一条操作路径，正式产物范围来自服务端声明。

import type { RJSFSchema } from "@rjsf/utils";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Alert, Breadcrumb, Button, Card, Empty, Flex, Result, Segmented, Skeleton, Typography } from "antd";
import { useEffect, useRef } from "react";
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
import { importFormats } from "../../components/item/import-dialog.tsx";
import { ProductDirectory } from "../../components/item/product-directory.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { evidenceParam } from "../../components/params-form/params-form.tsx";
import { CopyJobInfo, JobTypeKey } from "../../components/production/job-reference.tsx";
import { GraphButton, JobOrchestration } from "../../components/production/production-flow.tsx";
import { StatusTag } from "../../components/status-tag.tsx";
import { OUTPUT_MARKS } from "../../dicts/index.ts";
import { actionParams, itemAction } from "../../lib/item-action.ts";
import { Capabilities } from "./capabilities.tsx";
import { MethodDirectory } from "./method-directory.tsx";
import { Choice, MethodList } from "./method-list.tsx";
import { methodGroups, singleLabel } from "./methods.ts";
import { ProductImport } from "./product-import.tsx";
import { ProductionForm } from "./production-form.tsx";
import type { NewProductionSearch } from "./search.ts";

const route = getRouteApi("/games/$gameId/production/new");

/** 能生产的正式产品由注册声明提供，调用图不能代表产物。 */
export function makes(jobType: JobType, productId: string): boolean {
  return jobType.visibility === "PUBLIC" && jobType.kind !== "OBJECT_ACTION" && jobType.product_ids.includes(productId);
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

  const formHeading = useRef<HTMLDivElement>(null);
  const formParams = useRef<{ params: Record<string, unknown>; initial: Record<string, unknown> }>({
    params: {},
    initial: {},
  });
  const choices = useRef<HTMLDivElement>(null);
  const lastChoice = useRef<string | null>(null);
  const loading =
    products.isPending ||
    jobTypes.isPending ||
    presets.isPending ||
    (search.from_item !== undefined && origin.isPending) ||
    (search.from_job !== undefined && fromJob.isPending) ||
    (search.schedule !== undefined && editing.isPending);
  useEffect(() => {
    if (loading) return;
    if (search.type || search.preset) formHeading.current?.focus();
    else if (lastChoice.current)
      Array.from(choices.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])
        .find((button) => button.getAttribute("aria-label") === lastChoice.current)
        ?.focus();
  }, [search.type, search.preset, loading]);

  const failed = origin.error ?? products.error ?? jobTypes.error ?? presets.error ?? fromJob.error ?? editing.error;
  if (failed) return <Alert type="error" showIcon title={errorTitle(failed)} style={{ margin: 16 }} />;
  if (loading || products.data === undefined || jobTypes.data === undefined || presets.data === undefined)
    return <Skeleton active style={{ padding: 16 }} paragraph={{ rows: 10 }} />;
  const schedule = editing.data;
  if (schedule !== undefined && !schedule.actions.edit.allowed)
    return <Result status="warning" title={`「${schedule.name}」不能修改`} subTitle={schedule.actions.edit.reason} />;

  const all = jobTypes.data.items;
  const active = products.data.items.filter((p) => p.pending === null);
  const preset = presets.data.items.find((p) => p.key === search.preset);
  const typeKey = schedule?.job.type ?? search.type ?? preset?.job_type ?? fromJob.data?.type;
  const jobType = all.find((entry) => entry.type === typeKey);
  const selectedId =
    search.product ??
    jobType?.production_method?.primary_product_id ??
    (jobType?.product_ids.length === 1 ? jobType.product_ids[0] : undefined);
  const product: Product | undefined =
    selectedId === undefined
      ? jobType === undefined
        ? active[0]
        : undefined
      : active.find((p) => p.id === selectedId);
  if (selectedId !== undefined && product === undefined)
    return <Result status="404" title={`没有产品「${selectedId}」`} />;
  if (jobType && jobType.product_ids.length === 0)
    return <Result status="404" title={`「${jobType.title}」不是产品生产方式`} />;
  if (jobType && !product)
    return (
      <Result
        status="info"
        title="请选择这次生产的目标产品"
        extra={
          <Flex gap="small" wrap>
            {active
              .filter((p) => jobType.product_ids.includes(p.id))
              .map((p) => (
                <Button
                  key={p.id}
                  onClick={() => void navigate({ search: { ...search, product: p.id }, replace: true })}
                >
                  {p.title}
                </Button>
              ))}
          </Flex>
        }
      />
    );
  if (product === undefined) return <Result status="404" title="这个游戏还没有产品" />;
  if (search.preset !== undefined && preset === undefined)
    return <Result status="404" title={`没有预设「${search.preset}」`} />;
  if (typeKey !== undefined && (jobType === undefined || !makes(jobType, product.id)))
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
  const types = all.filter((entry) => makes(entry, product.id));
  // 关联目录只提供导航。可选预设、直接入口和提交目标仍只认正式产物。
  const groups = methodGroups(
    all.filter(
      (entry) =>
        makes(entry, product.id) ||
        (entry.visibility === "PUBLIC" &&
          entry.production_method?.related_product_ids?.includes(product.id) &&
          active.some((p) => p.id === entry.production_method?.primary_product_id)),
    ),
    product.id,
  );
  const method = jobType?.production_method;
  const axis = method?.axis;
  const option = search.option;
  if (
    option !== undefined &&
    (!axis ||
      (method.entry_type !== search.type && method.batch_type !== search.type) ||
      !axis.values.some((v) => v.value === option) ||
      search.from_item ||
      search.preset ||
      search.from_job ||
      search.evidence ||
      search.schedule)
  )
    return <Result status="warning" title="此生产方式不支持所选规格" />;
  const selectedOption = axis && option !== undefined ? { [axis.parameter]: option } : undefined;
  const typePresets = presets.data.items.filter((p) => types.some((t) => t.type === p.job_type));
  const go = (next: NewProductionSearch) => void navigate({ search: next, replace: true });
  const openSchedule = (saved: Schedule) =>
    void navigate({ to: "/games/$gameId/schedules", params: { gameId }, search: { open: `schedule:${saved.id}` } });
  const choosePreset = (p: Preset) => {
    lastChoice.current = p.title;
    go({ product: product.id, type: p.job_type, preset: p.key });
  };
  const chooseMethod = (entry: JobType) => {
    lastChoice.current = entry.title;
    go({ product: entry.production_method?.primary_product_id ?? product.id, type: entry.type });
  };

  return (
    <PageContainer
      title={schedule === undefined ? "新建生产" : "修改定时生产"}
      context={
        jobType && !schedule ? (
          <Breadcrumb
            aria-label="生产路径"
            items={[
              {
                title: (
                  <Link
                    to="/games/$gameId/production/new"
                    params={{ gameId }}
                    search={{ product: product.id }}
                    replace
                    style={{ color: "var(--ant-color-link, #1677ff)" }}
                  >
                    {product.title} · 选择生产方式
                  </Link>
                ),
              },
              { title: jobType.title },
            ]}
          />
        ) : (
          `目标产品　${product.title}`
        )
      }
      directory={
        schedule === undefined ? (
          <>
            <ProductDirectory
              products={active}
              selected={product.id}
              onSelect={(id: string) => {
                lastChoice.current = null;
                go({ product: id });
              }}
            />
            {jobType ? (
              <MethodDirectory
                groups={groups}
                products={active}
                presets={typePresets}
                job={jobType}
                preset={preset}
                onChoose={chooseMethod}
                onPreset={choosePreset}
              />
            ) : null}
          </>
        ) : undefined
      }
    >
      {jobType === undefined ? (
        <div ref={choices}>
          <div style={{ padding: "4px 8px" }}>
            <Flex align="center" justify="space-between" gap="middle" wrap>
              <Flex gap="middle" align="center">
                <Typography.Title level={5} style={{ margin: 0 }}>
                  选择生产方式
                </Typography.Title>
                <Typography.Text type="secondary">
                  直接方式 {groups.standard.length + Number(product.importable)} 种
                  {groups.related.length ? `，关联入口 ${groups.related.length} 个` : ""}
                  {groups.calibration.length ? `，另有 ${groups.calibration.length} 种实验方式` : ""}
                </Typography.Text>
              </Flex>
              <Flex align="center" gap="middle" wrap>
                <Capabilities
                  all={all}
                  products={active}
                  selected={product.id}
                  choose={(entry, value) => {
                    lastChoice.current = entry.title;
                    go({ product: entry.production_method?.primary_product_id, type: entry.type, option: value });
                  }}
                />
                <Link to="/games/$gameId/items" params={{ gameId }} search={{ product: product.id }}>
                  查看已有素材
                </Link>
              </Flex>
            </Flex>
            <Typography.Paragraph type="secondary" style={{ marginTop: 6 }}>
              {product.importable && !types.length
                ? `从本地文件导入${product.title}，导入成功后查看素材详情。`
                : "选择生产方式后可配置参数，提交前请核对用量与执行计划。"}
            </Typography.Paragraph>
            <section aria-label="生产方式">
              {types.length === 0 && !product.importable && !groups.related.length ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`没有能产出${product.title}的生产方式`}>
                  <Link to="/games/$gameId/items" params={{ gameId }} search={{ product: product.id }}>
                    查看已有素材与来源
                  </Link>
                </Empty>
              ) : (
                <MethodList groups={groups} products={active} onChoose={chooseMethod} />
              )}
              {product.importable ? (
                <Flex style={{ marginBlock: 16 }} gap="middle" align="center" wrap>
                  <ProductImport key={product.id} gameId={gameId} product={product} primary={types.length === 0} />
                  <Typography.Text type="secondary">{importFormats(product.media.content)}</Typography.Text>
                </Flex>
              ) : null}
            </section>
            {typePresets.length > 0 ? (
              <section aria-label="预设" style={{ marginTop: 24 }}>
                <Typography.Title level={5}>预设</Typography.Title>
                {typePresets.map((p) => (
                  <Choice
                    key={p.key}
                    title={p.title}
                    description={p.description}
                    paid={all.find((t) => t.type === p.job_type)?.paid ?? false}
                    onClick={() => choosePreset(p)}
                  />
                ))}
              </section>
            ) : null}
          </div>
        </div>
      ) : (
        <Card
          extra={
            <GraphButton key={jobType.type}>
              {() => <JobOrchestration gameId={gameId} products={active} job={jobType} types={all} />}
            </GraphButton>
          }
          title={
            <Flex ref={formHeading} tabIndex={-1} gap="small" align="center" wrap>
              <span>{schedule === undefined ? jobType.title : `${schedule.name} · ${jobType.title}`}</span>
              {jobType.paid ? (
                <Typography.Text type="warning" style={{ fontSize: 13 }}>
                  涉及付费
                </Typography.Text>
              ) : null}
              {preset ? (
                <StatusTag tone={OUTPUT_MARKS.fromPreset.tone}>
                  {OUTPUT_MARKS.fromPreset.title}「{preset.title}」
                </StatusTag>
              ) : null}
            </Flex>
          }
        >
          <Flex gap="small" align="center" wrap style={{ marginBottom: 14 }}>
            <JobTypeKey type={jobType.type} />
            <CopyJobInfo gameId={gameId} products={active} definition={jobType} />
          </Flex>
          {schedule === undefined && method?.batch_type && jobType ? (
            <Flex align="center" gap="small" wrap style={{ marginBottom: 14 }}>
              <Segmented
                aria-label="生成方式"
                options={[
                  { label: singleLabel(jobType), value: method.entry_type },
                  { label: "批量", value: method.batch_type },
                ]}
                value={jobType.type}
                onChange={(type) => {
                  const target = all.find((entry) => entry.type === type)?.production_method?.axis;
                  const selected = axis ? formParams.current.params[axis.parameter] : undefined;
                  const explicit =
                    option !== undefined || (axis && selected !== formParams.current.initial[axis.parameter]);
                  go({
                    product: product.id,
                    type,
                    ...(explicit &&
                    target &&
                    typeof selected === "string" &&
                    target.values.some((v) => v.value === selected)
                      ? { option: selected }
                      : {}),
                  });
                }}
              />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {singleLabel(jobType)}和批量分别保存草稿
              </Typography.Text>
            </Flex>
          ) : null}
          <ProductionForm
            key={`${option ?? ""}:${search.from_item ?? ""}:${jobType.type}:${preset?.key ?? ""}:${fromJob.data?.id ?? ""}:${search.evidence ?? ""}:${schedule?.id ?? ""}`}
            gameId={gameId}
            jobType={jobType}
            all={all}
            initialOverrides={selectedOption}
            onParams={(next, initial) => {
              formParams.current = { params: next, initial };
            }}
            prefill={derived ?? schedule?.job.params ?? preset?.params ?? fromJob.data?.params ?? reselect ?? undefined}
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
    </PageContainer>
  );
}
