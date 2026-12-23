// 算子 (ADR-0036 §2, list template, read-only; ADR-0025 §5): the game's preferences (declared on Job types, G3) and
// allocators (G6) with what they are for and which is the default — registry data, read whole — and the model
// settings: the image provider (ADR-0019 §1), the audio provider (ADR-0042 §7) and the text model (ADR-0019 §12). 「用于哪里」 is derived here: a
// preference serves the type declaring it and every type that runs that type as its child without declaring its own
// (the batch passing `preference` through).
import { getRouteApi } from "@tanstack/react-router";
import { Alert, Flex, Typography } from "antd";
import type { ReactNode } from "react";
import { errorTitle } from "../../api/client.ts";
import { type Allocator, useAllocators } from "../../api/queries/albums.ts";
import { type JobType, useJobTypes, useProducts } from "../../api/queries/games.ts";
import { type ListColumn, ListTable, orDash } from "../../components/list-table.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { DictTag, StatusTag } from "../../components/status-tag.tsx";
import { ORIGIN } from "../../dicts/index.ts";
import { MARK } from "../../dicts/tone.ts";
import { AudioProviderSection } from "./audio-provider.tsx";
import { ImageProviderSection } from "./image-provider.tsx";
import { TextProviderSection } from "./text-provider.tsx";

const route = getRouteApi("/games/$gameId/operators");

interface PreferenceRow {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly declaredBy: JobType;
  readonly usedBy: readonly JobType[];
  readonly isDefault: boolean;
}

/** One row per declared preference, with the types that use it (the declaring one first). */
export function preferenceRows(types: readonly JobType[]): PreferenceRow[] {
  return types.flatMap((declaredBy) => {
    if (declaredBy.preferences === null) return [];
    const { allowed, default: chosen } = declaredBy.preferences;
    const inheriting = types.filter((t) => t.preferences === null && t.child_types.includes(declaredBy.type));
    return allowed.map((preference) => ({
      key: `${declaredBy.type}:${preference.id}`,
      title: preference.title,
      description: preference.description,
      declaredBy,
      usedBy: [declaredBy, ...inheriting],
      isDefault: preference.id === chosen,
    }));
  });
}

const DefaultMark = ({ on }: { readonly on: boolean }) => (on ? <StatusTag tone={MARK}>默认</StatusTag> : null);

function Section({
  id,
  title,
  children,
}: {
  readonly id?: string;
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section id={id} aria-label={title}>
      <Typography.Title level={5}>{title}</Typography.Title>
      {children}
    </section>
  );
}

export function OperatorsPage() {
  const { gameId } = route.useParams();
  const jobTypes = useJobTypes(gameId);
  const allocators = useAllocators(gameId);
  const products = useProducts(gameId);
  const failed = jobTypes.error ?? allocators.error ?? products.error;
  const preferences = preferenceRows(jobTypes.data?.items ?? []);

  const productTitle = (id: string) => products.data?.items.find((p) => p.id === id)?.title ?? id;
  const preferenceColumns: ListColumn<PreferenceRow>[] = [
    {
      key: "title",
      title: "偏好",
      nowrap: true,
      render: (_, row) => <Typography.Text strong>{row.title}</Typography.Text>,
    },
    { key: "default", title: "默认", nowrap: true, render: (_, row) => <DefaultMark on={row.isDefault} /> },
    {
      key: "used_by",
      title: "用于",
      render: (_, row) => row.usedBy.map((type) => type.title).join("、"),
    },
    {
      key: "description",
      title: "说明",
      render: (_, row) => <Typography.Text type="secondary">{orDash(row.description)}</Typography.Text>,
    },
  ];
  const allocatorColumns: ListColumn<Allocator>[] = [
    {
      key: "title",
      title: "分配算子",
      nowrap: true,
      render: (_, row) => <Typography.Text strong>{row.title}</Typography.Text>,
    },
    { key: "default", title: "默认", nowrap: true, render: (_, row) => <DefaultMark on={row.default} /> },
    { key: "origin", title: "来源", nowrap: true, render: (_, row) => <DictTag dict={ORIGIN} value={row.origin} /> },
    {
      key: "products",
      title: "用于",
      render: (_, row) => (row.product_ids.length === 0 ? "全部产品" : row.product_ids.map(productTitle).join("、")),
    },
    {
      key: "description",
      title: "说明",
      render: (_, row) => <Typography.Text type="secondary">{orDash(row.description)}</Typography.Text>,
    },
  ];
  return (
    <PageContainer
      surface
      title="算子"
      description="偏好与分配算子由游戏代码声明，这里只读；生图供应商是本游戏唯一的运行时设置。"
    >
      <Flex vertical gap="large">
        {failed ? <Alert type="error" showIcon title={errorTitle(failed)} /> : null}
        {preferences.length > 0 || jobTypes.isPending ? (
          <Section title="偏好">
            <ListTable<PreferenceRow>
              dataSource={preferences}
              total={preferences.length}
              loading={jobTypes.isPending}
              columns={preferenceColumns}
              rowKey={(row) => row.key}
              widthKey={`${gameId}:operators-preferences`}
            />
          </Section>
        ) : (
          <Typography.Text type="secondary">当前游戏未配置偏好</Typography.Text>
        )}
        <Section title="分配算子">
          <ListTable<Allocator>
            dataSource={allocators.data?.items ?? []}
            total={allocators.data?.items.length ?? 0}
            loading={allocators.isPending}
            columns={allocatorColumns}
            rowKey={(row) => row.id}
            widthKey={`${gameId}:operators-allocators`}
          />
        </Section>
        <Section id="image-provider" title="生图供应商">
          <ImageProviderSection gameId={gameId} />
        </Section>
        <Section id="audio-provider" title="音频供应商">
          <AudioProviderSection gameId={gameId} />
        </Section>
        <Section id="text-provider" title="文本模型">
          <TextProviderSection gameId={gameId} />
        </Section>
      </Flex>
    </PageContainer>
  );
}
