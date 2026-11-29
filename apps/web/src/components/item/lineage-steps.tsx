// An item's lineage (ADR-0024 §2, white-listed in ADR-0032 §2): I5 gives nodes and edges in no promised order; here they
// are laid out from the farthest upstream to the item itself, one step per distance (an item's sources one step up,
// their sources two steps up…). Each node names its role (「主卡」) and links into the drawer; a purged source reads
// 「来源已清除」. The page supplies the role titles and what a click does.
import type { components } from "@erp4/api-types";
import { Flex, Steps, Typography } from "antd";

type ItemLineage = components["schemas"]["ItemLineage"];
type ItemSummary = components["schemas"]["ItemSummary"];

export interface LineageEntry {
  readonly node: ItemSummary;
  /** The edge that reached it: the item it is a source of and in which role. */
  readonly via: { readonly itemId: string; readonly role: string; readonly position: number | null } | null;
}

/** Steps from the farthest upstream to the item: each node at its shortest distance, edges in role order. */
export function lineageSteps(lineage: ItemLineage, itemId: string): LineageEntry[][] {
  const byId = new Map(lineage.nodes.map((node) => [node.id, node]));
  const self = byId.get(itemId) ?? ({ id: itemId, purged: true } as const);
  const seen = new Set([itemId]);
  const levels: LineageEntry[][] = [[{ node: self, via: null }]];
  for (let current = levels[0] ?? []; current.length > 0; ) {
    const next: LineageEntry[] = [];
    for (const entry of current)
      for (const edge of lineage.edges.filter((e) => e.item_id === entry.node.id)) {
        if (seen.has(edge.source_item_id)) continue;
        seen.add(edge.source_item_id);
        next.push({
          node: byId.get(edge.source_item_id) ?? { id: edge.source_item_id, purged: true },
          via: { itemId: edge.item_id, role: edge.role, position: edge.position },
        });
      }
    if (next.length > 0) levels.push(next);
    current = next;
  }
  return levels.reverse();
}

export interface LineageStepsProps {
  readonly lineage: ItemLineage;
  readonly itemId: string;
  /** The role's title as the product of the item it feeds declares it (「主卡」), with a position for many-roles. */
  readonly roleTitle: (productId: string, role: string) => string;
  readonly productTitle: (productId: string) => string;
  readonly onOpen: (node: Extract<ItemSummary, { purged: false }>) => void;
}

export function LineageSteps({ lineage, itemId, roleTitle, productTitle, onOpen }: LineageStepsProps) {
  const levels = lineageSteps(lineage, itemId);
  const productOf = (id: string) => {
    const node = lineage.nodes.find((n) => n.id === id);
    return node === undefined || node.purged ? undefined : node.product_id;
  };
  const describe = ({ node, via }: LineageEntry) => {
    const feeds = via === null ? undefined : productOf(via.itemId);
    const role =
      via === null || feeds === undefined
        ? null
        : `${roleTitle(feeds, via.role)}${via.position === null ? "" : ` ${via.position + 1}`}`;
    if (node.purged)
      return (
        <Typography.Text key={node.id} type="secondary">
          {role === null ? "" : `${role}：`}来源已清除
        </Typography.Text>
      );
    const label = `${node.title}（${productTitle(node.product_id)}）`;
    return (
      <Flex key={node.id} gap={4} align="baseline">
        {role === null ? null : <Typography.Text type="secondary">{role}：</Typography.Text>}
        {node.id === itemId ? (
          <Typography.Text strong>{label}</Typography.Text>
        ) : (
          <Typography.Link onClick={() => onOpen(node)}>{label}</Typography.Link>
        )}
      </Flex>
    );
  };
  return (
    <Steps
      orientation="vertical"
      size="small"
      current={levels.length - 1}
      items={levels.map((level, index) => ({
        key: level[0]?.node.id ?? String(index),
        title: index === levels.length - 1 ? "本件" : `上游 ${levels.length - 1 - index} 层`,
        content: (
          <Flex vertical gap={2}>
            {level.map(describe)}
          </Flex>
        ),
      }))}
    />
  );
}
