// 执行身份取本次原料、对象或实际产物，目标产品只取受理时留下的依据。
import { BookOutlined } from "@ant-design/icons";
import { Flex, Tag, Typography, theme } from "antd";
import type { Product } from "../../api/queries/games.ts";
import { type ItemRow, useItemsByIds } from "../../api/queries/items.ts";
import type { Job } from "../../api/queries/jobs.ts";
import { ProductIcon } from "../../components/item/item-thumb.tsx";
import { appearanceColors } from "../../dicts/appearance.tsx";
import { OBJECT_KIND } from "../../dicts/index.ts";
import { shortCode } from "../../lib/format.ts";

export const useRecordItems = (gameId: string, jobs: readonly Job[]) =>
  useItemsByIds(
    gameId,
    jobs.flatMap((job) => [
      ...job.inputs.filter((input) => input.ref_kind === "ITEM").map((input) => input.ref_id),
      ...(job.outputs.first?.ref_kind === "ITEM" ? [job.outputs.first.ref_id] : []),
    ]),
  );

export function recordTitle(job: Job, items: ReadonlyMap<string, ItemRow> | undefined, action: string): string {
  const inputs = [...new Set(job.inputs.filter((input) => input.ref_kind === "ITEM").map((input) => input.ref_id))];
  if (inputs.length === 1) {
    const input = items?.get(inputs[0] as string);
    if (input) return input.title;
  }
  if (job.target) return `${OBJECT_KIND[job.target.kind].title} ${shortCode(job.target.id)}`;
  const first = job.outputs.first;
  return (
    (first?.ref_kind === "ITEM" ? items?.get(first.ref_id)?.title : undefined) ?? `${action} #${shortCode(job.id)}`
  );
}

export function RecordIdentity({
  job,
  title,
  onOpen,
}: {
  readonly job: Job;
  readonly title: string;
  readonly onOpen: () => void;
}) {
  return (
    <Flex vertical style={{ minWidth: 145, maxWidth: 290 }}>
      <Typography.Link
        href="#"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onOpen();
        }}
        style={{ fontWeight: 600, whiteSpace: "normal", overflowWrap: "anywhere" }}
      >
        {title}
      </Typography.Link>
      <Typography.Text
        type="secondary"
        style={{ fontSize: 12 }}
        copyable={{ text: job.id, tooltips: ["复制执行 ID", "已复制"] }}
        onClick={(event) => event.stopPropagation()}
      >
        #{shortCode(job.id)}
      </Typography.Text>
    </Flex>
  );
}

export function RecordProducts({
  job,
  products,
  items,
}: {
  readonly job: Job;
  readonly items: ReadonlyMap<string, ItemRow> | undefined;
  readonly products: readonly Product[];
}) {
  const { token } = theme.useToken();
  const raw = job.basis.output_types;
  if (!raw?.length && job.target?.kind === "ALBUM") return <Tag icon={<BookOutlined />}>册</Tag>;
  const first = job.outputs.first;
  const actual = raw === undefined && first?.ref_kind === "ITEM" ? items?.get(first.ref_id)?.product_id : undefined;
  const ids = raw ?? (actual ? [actual] : []);
  if (!ids.length)
    return (
      <Typography.Text type="secondary">
        {job.target ? OBJECT_KIND[job.target.kind].title : raw === undefined ? "目标未记录" : "工具"}
      </Typography.Text>
    );
  return (
    <Flex wrap gap={4}>
      {ids.map((id) => {
        const product = products.find((entry) => entry.id === id);
        const colors = appearanceColors(token, product?.appearance?.color ?? null);
        return (
          <Tag
            key={id}
            icon={<ProductIcon product={product} />}
            style={{ color: colors.fg, background: colors.bg, border: 0, margin: 0 }}
          >
            {actual ? "首件 · " : null}
            {product?.title ?? id}
          </Tag>
        );
      })}
    </Flex>
  );
}
