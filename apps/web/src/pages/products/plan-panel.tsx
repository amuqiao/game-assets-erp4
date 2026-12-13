// 产品与档位页顶部的待确认区（ADR-0043 §4–§5）：代码里的产品声明与已生效的声明有会影响旧件的差异时，每条一行——类别、差异、
// 影响件数，可展开看差异与不合规件；确认在对话框里做。确认执行中（条目带 `job_id`）按钮不可点，计划轮询到条目消失。
import { Button, Card, Collapse, Flex, Typography } from "antd";
import { useState } from "react";
import type { Product } from "../../api/queries/games.ts";
import { type PlanEntry, usePlan } from "../../api/queries/product-plan.ts";
import { DictTag } from "../../components/status-tag.tsx";
import { PLAN_KIND, PRODUCT_CHANGE_CATEGORY } from "../../dicts/index.ts";
import { formatNumber } from "../../lib/format.ts";
import { ApplyDialog } from "./apply-dialog.tsx";

const short = (value: unknown): string => {
  const json = JSON.stringify(value ?? null);
  return json.length > 80 ? `${json.slice(0, 77)}...` : json;
};

function Details({ entry }: { readonly entry: PlanEntry }) {
  return (
    <Flex vertical gap={4}>
      {entry.changes.map((c) => (
        <Typography.Text key={`${c.category}:${c.path}`}>
          {PRODUCT_CHANGE_CATEGORY[c.category].title} {c.path}：{short(c.before)} → {short(c.after)}
        </Typography.Text>
      ))}
      {(entry.impact?.samples ?? []).map((s) => (
        <Typography.Text key={s.item_id} type="secondary">
          不合规件 {s.item_id}：{s.codes.join("、")}
        </Typography.Text>
      ))}
    </Flex>
  );
}

export function PlanPanel({ gameId, products }: { readonly gameId: string; readonly products: readonly Product[] }) {
  const plan = usePlan(gameId);
  const [confirming, setConfirming] = useState<PlanEntry | undefined>(undefined);
  const entries = plan.data?.entries ?? [];
  if (entries.length === 0) return null;
  const titleOf = (id: string) => products.find((p) => p.id === id)?.title ?? id;
  return (
    <Card size="small" title="待确认的产品变更" aria-label="待确认的产品变更">
      <Flex vertical gap="small">
        {entries.map((entry) => (
          <Flex key={entry.product_id} vertical gap={4}>
            <Flex gap={8} align="center" wrap>
              <DictTag dict={PLAN_KIND} value={entry.kind} />
              <Typography.Text strong>
                {titleOf(entry.product_id)}
                {entry.renamed_to === null ? "" : ` → ${titleOf(entry.renamed_to)}`}
              </Typography.Text>
              <Typography.Text type="secondary">
                {entry.impact === null
                  ? "件数统计中"
                  : `${formatNumber(entry.impact.items)} 件，${formatNumber(entry.impact.noncompliant)} 件不合规`}
              </Typography.Text>
              <Button size="small" danger disabled={entry.job_id !== null} onClick={() => setConfirming(entry)}>
                {entry.job_id === null ? "确认…" : "执行中"}
              </Button>
            </Flex>
            <Collapse
              ghost
              size="small"
              items={[{ key: "details", label: "差异与不合规件", children: <Details entry={entry} /> }]}
            />
          </Flex>
        ))}
      </Flex>
      {confirming === undefined ? null : (
        <ApplyDialog
          gameId={gameId}
          entry={confirming}
          title={titleOf(confirming.product_id)}
          onClose={() => setConfirming(undefined)}
        />
      )}
    </Card>
  );
}
