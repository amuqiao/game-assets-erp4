// 产品目录和方式选择共用一条操作路径，正式产物范围来自服务端声明。

import {
  ApartmentOutlined,
  CloudOutlined,
  CopyOutlined,
  ExperimentOutlined,
  RightOutlined,
  StarOutlined,
} from "@ant-design/icons";
import type { RJSFSchema } from "@rjsf/utils";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Alert, Button, Card, Empty, Flex, Result, Skeleton, Typography, theme } from "antd";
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
import { ProductDirectory } from "../../components/item/product-directory.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { evidenceParam } from "../../components/params-form/params-form.tsx";
import { StatusTag } from "../../components/status-tag.tsx";
import { OUTPUT_MARKS } from "../../dicts/index.ts";
import { actionParams, itemAction } from "../../lib/item-action.ts";
import { ProductionForm } from "./production-form.tsx";
import type { NewProductionSearch } from "./search.ts";

const route = getRouteApi("/games/$gameId/production/new");

/** 能生产的正式产品由注册声明提供，调用图不能代表产物。 */
export function makes(jobType: JobType, productId: string): boolean {
  return jobType.visibility === "PUBLIC" && jobType.kind !== "OBJECT_ACTION" && jobType.product_ids.includes(productId);
}

function Choice({
  title,
  description,
  paid,
  kind,
  onClick,
}: {
  readonly title: string;
  readonly description: string;
  readonly paid: boolean;
  readonly kind?: JobType["kind"];
  readonly onClick: () => void;
}) {
  const { token } = theme.useToken();
  const Icon =
    kind === undefined
      ? StarOutlined
      : kind === "BATCH"
        ? CopyOutlined
        : kind === "COMPOSITE"
          ? ApartmentOutlined
          : paid
            ? CloudOutlined
            : ExperimentOutlined;
  return (
    <Button
      type="text"
      block
      aria-label={title}
      onClick={onClick}
      style={{
        height: "auto",
        whiteSpace: "normal",
        padding: "11px 8px",
        textAlign: "start",
        justifyContent: "start",
        borderBottom: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: 0,
      }}
    >
      <Flex align="center" gap="middle" style={{ width: "100%", minWidth: 0 }}>
        <Icon
          style={{
            background: token.colorPrimaryBg,
            color: token.colorPrimaryText,
            fontSize: 19,
            padding: 10,
            borderRadius: 8,
            flexShrink: 0,
          }}
        />
        <Flex vertical gap={2} style={{ flex: 1, minWidth: 0 }}>
          <Typography.Text strong>{title}</Typography.Text>
          <Typography.Paragraph
            type="secondary"
            ellipsis={{ rows: 1, tooltip: description }}
            style={{ margin: 0, fontWeight: "normal", fontSize: 13, maxWidth: "52ch" }}
          >
            {description}
          </Typography.Paragraph>
        </Flex>
        {paid ? (
          <Typography.Text type="warning" style={{ flex: "none", fontSize: token.fontSizeSM }}>
            涉及付费
          </Typography.Text>
        ) : null}
        <Typography.Text style={{ color: token.colorLink, whiteSpace: "nowrap" }}>
          配置 <RightOutlined />
        </Typography.Text>
      </Flex>
    </Button>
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

  const formHeading = useRef<HTMLDivElement>(null);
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
  const selectedId = search.product ?? (jobType?.product_ids.length === 1 ? jobType.product_ids[0] : undefined);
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
  const typePresets = presets.data.items.filter((p) => types.some((t) => t.type === p.job_type));
  const go = (next: NewProductionSearch) => void navigate({ search: next, replace: true });
  const openSchedule = (saved: Schedule) =>
    void navigate({ to: "/games/$gameId/schedules", params: { gameId }, search: { open: `schedule:${saved.id}` } });
  const choosePreset = (p: Preset) => go({ product: product.id, type: p.job_type, preset: p.key });

  return (
    <PageContainer
      title={schedule === undefined ? "新建生产" : "修改定时生产"}
      context={`目标产品　${product.title}`}
      directory={
        schedule === undefined ? (
          <ProductDirectory
            products={active}
            selected={product.id}
            onSelect={(id: string) => {
              lastChoice.current = null;
              go({ product: id });
            }}
          />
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
                <Typography.Text type="secondary">共 {types.length} 种</Typography.Text>
              </Flex>
              <Link to="/games/$gameId/items" params={{ gameId }} search={{ product: product.id }}>
                查看已有素材
              </Link>
            </Flex>
            <Typography.Paragraph type="secondary" style={{ marginTop: 6 }}>
              选好方式后填写参数，核对无误再提交。
            </Typography.Paragraph>
            <section aria-label="生产方式">
              {types.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`没有能产出${product.title}的生产方式`}>
                  <Link to="/games/$gameId/items" params={{ gameId }} search={{ product: product.id }}>
                    {product.importable ? "去素材库导入" : "查看已有素材与来源"}
                  </Link>
                </Empty>
              ) : (
                types.map((entry) => (
                  <Choice
                    key={entry.type}
                    kind={entry.kind}
                    title={entry.title}
                    description={entry.description}
                    paid={entry.paid}
                    onClick={() => {
                      lastChoice.current = entry.title;
                      go({ product: product.id, type: entry.type });
                    }}
                  />
                ))
              )}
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
                    onClick={() => {
                      lastChoice.current = p.title;
                      choosePreset(p);
                    }}
                  />
                ))}
              </section>
            ) : null}
          </div>
        </div>
      ) : (
        <Card
          extra={
            schedule === undefined ? <Button onClick={() => go({ product: product.id })}>更换方式</Button> : undefined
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
          <ProductionForm
            key={`${search.from_item ?? ""}:${jobType.type}:${preset?.key ?? ""}:${fromJob.data?.id ?? ""}:${search.evidence ?? ""}:${schedule?.id ?? ""}`}
            gameId={gameId}
            jobType={jobType}
            all={all}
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
