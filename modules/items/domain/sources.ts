// An item's sources against its product's declared roles (ADR-0023 §2, ADR-0024 §2): every role is declared, a single
// role has one item (`position` null, stored as 0), a many-role has positions 0..n-1 within `{ min, max }`, required
// roles are present, and each source is an item of the role's product in the same game, not deleted.
import { type Issue, issue } from "./issues.ts";
import type { ProductSpec } from "./products.ts";

export interface SourceLink {
  readonly role: string;
  /** Null for a single role; the order within a many-role otherwise. */
  readonly position: number | null;
  readonly item_id: string;
}

/** What the store knows about a source item (absent: no live item with that id in the game). */
export interface FoundSource {
  readonly product_id: string;
}

/** A link as stored: a single role at position 0. */
export interface StoredLink {
  readonly role: string;
  readonly position: number;
  readonly source_item_id: string;
}

export interface CheckedSources {
  readonly links: readonly StoredLink[];
  readonly issues: readonly Issue[];
}

export function checkSources(
  product: ProductSpec,
  links: readonly SourceLink[],
  found: ReadonlyMap<string, FoundSource>,
): CheckedSources {
  const issues: Issue[] = [];
  const stored: StoredLink[] = [];
  const byRole = new Map<string, number[]>();
  for (const [index, link] of links.entries()) {
    const role = product.sources.find((s) => s.role === link.role);
    if (role === undefined) {
      issues.push(issue([index, "role"], "NOT_ALLOWED", `产品 ${product.id} 没有来源角色「${link.role}」`));
      continue;
    }
    if (role.many === null && link.position !== null) {
      issues.push(issue([index, "position"], "NOT_ALLOWED", "单件角色不带位置（null）"));
      continue;
    }
    if (role.many !== null && link.position === null) {
      issues.push(issue([index, "position"], "REQUIRED", "多件角色要给位置"));
      continue;
    }
    const position = link.position ?? 0;
    const positions = byRole.get(link.role) ?? [];
    if (positions.includes(position)) {
      issues.push(issue([index, "position"], "DUPLICATE", "同一角色的位置重复"));
      continue;
    }
    byRole.set(link.role, [...positions, position]);
    const source = found.get(link.item_id);
    if (source === undefined) issues.push(issue([index, "item_id"], "REF_NOT_FOUND", "来源件不存在或已删除"));
    else if (source.product_id !== role.product)
      issues.push(issue([index, "item_id"], "REF_PRODUCT_MISMATCH", `来源件应为产品 ${role.product}`));
    else stored.push({ role: link.role, position, source_item_id: link.item_id });
  }
  for (const role of product.sources) {
    const positions = [...(byRole.get(role.role) ?? [])].sort((a, b) => a - b);
    if (positions.length === 0) {
      if (role.required) issues.push(issue([], "REQUIRED", `缺少来源角色「${role.role}」`));
      continue;
    }
    if (role.many === null) continue;
    if (positions.some((p, i) => p !== i))
      issues.push(issue([], "NOT_ALLOWED", `来源角色「${role.role}」的位置须从 0 起连续`));
    if (positions.length < role.many.min || positions.length > role.many.max)
      issues.push(
        issue(
          [],
          "OUT_OF_RANGE",
          `来源角色「${role.role}」须有 ${role.many.min}–${role.many.max} 件，现有 ${positions.length}`,
        ),
      );
  }
  return { links: stored, issues };
}
