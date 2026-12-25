// Creating items (ADR-0024 §1, ADR-0023 §4, ADR-0018 §1) in the caller's transaction: a production result through the
// service, or an import. Lock order is fixed — the ladder row FOR SHARE, then the item and source rows, then the
// ledger rows — so a creation never commits with the grade of rules being replaced, and a reclaim of a file either
// finishes before (the creation fails with ITEM_CONTENT_MISSING) or never sees the file unreferenced.

import { AppError, type Audit, newId, type Tx } from "@erp4/platform";
import { checkAttributes } from "@erp4/sdk";
import type { CreateItemsInput, NewItem } from "../contract/index.ts";
import type { ResolvedGrade } from "../domain/conditions.ts";
import { type Issue, issue, under } from "../domain/issues.ts";
import type { Catalog, ProductSpec } from "../domain/products.ts";
import { checkSources, type StoredLink } from "../domain/sources.ts";
import type { Catalogs } from "./catalog.ts";
import { gradingOf } from "./ladders.ts";
import type { BlobLedger, ItemStore, LadderStore, NewItemRow } from "./ports.ts";
import { issuesError } from "./problems.ts";
import { requireApproved } from "./review.ts";

export interface CreateDeps {
  readonly catalogs: Catalogs;
  readonly items: ItemStore;
  readonly ladders: LadderStore;
  readonly ledger: BlobLedger;
  readonly audit: Audit;
}

/** The product items may be created for: declared in the code. */
export function activeProduct(catalog: Catalog, productId: string): ProductSpec {
  const product = catalog.product(productId);
  if (product === undefined) throw new AppError("PRODUCT_NOT_FOUND", { detail: productId });
  if (!product.active) throw new AppError("PRODUCT_FROZEN", { detail: productId });
  return product;
}

/** Media types against the product's lists; issues relative to the item (`content/media_type`, `report/…`). */
export function checkMedia(product: ProductSpec, item: Pick<NewItem, "content" | "report">): Issue[] {
  const issues: Issue[] = [];
  if (!product.media.content.includes(item.content.media_type))
    issues.push(
      issue(["content", "media_type"], "NOT_ALLOWED", `原件媒体类型须为 ${product.media.content.join(" / ")}`),
    );
  if (item.report !== null && !product.media.report.includes(item.report.media_type))
    issues.push(
      issue(
        ["report", "media_type"],
        "NOT_ALLOWED",
        product.media.report.length === 0 ? "产品不接受报告" : `报告媒体类型须为 ${product.media.report.join(" / ")}`,
      ),
    );
  return issues;
}

export interface CreateOptions {
  /** Where item `i`'s fields are in the caller's request (pointers of the errors). */
  readonly at: (index: number) => readonly (string | number)[];
  readonly action: "ITEM_CREATE" | "ITEM_IMPORT";
  readonly import_key: string | null;
}

/** Item snapshot for the audit record: business fields, no bytes. */
function auditSnapshot(row: NewItemRow, grade: string, links: readonly StoredLink[]) {
  return {
    product_id: row.product_id,
    attributes: row.attributes,
    grade,
    recommended: row.recommended,
    review_status: row.review_status,
    producer_job_id: row.producer_job_id,
    content: row.content,
    report: row.report,
    sources: links.map((l) => ({ role: l.role, position: l.position, item_id: l.source_item_id })),
    ...(row.import_key === null ? {} : { import_key: row.import_key }),
  };
}

export async function createItemsIn(
  tx: Tx,
  deps: CreateDeps,
  input: CreateItemsInput,
  options: CreateOptions,
): Promise<string[]> {
  if (input.items.length === 0) return [];
  const catalog = await deps.catalogs.load(tx, input.game_id);
  const product = activeProduct(catalog, input.product_id);
  await deps.catalogs.lockProducts(tx, input.game_id, [input.product_id]);

  const sourcesToCheck = input.items.flatMap((item) => item.sources.map((s) => s.item_id));
  await requireApproved(tx, deps, input.game_id, sourcesToCheck);

  // 1. The rules in effect, locked against a concurrent save / start-up regrade until this transaction ends.
  let grading: readonly ResolvedGrade[] = [];
  if (product.grading) {
    const ladder = await deps.ladders.lockShare(tx, input.game_id, input.product_id);
    if (ladder === undefined)
      throw new Error(`No grade ladder row for ${input.game_id}/${input.product_id}: the start-up sync did not run`);
    grading = gradingOf(catalog, product, ladder);
  }

  const attributeIssues: Issue[] = [];
  const mediaIssues: Issue[] = [];
  const sourceIssues: Issue[] = [];
  const found = await deps.items.findLive(
    tx,
    input.game_id,
    input.items.flatMap((item) => item.sources.map((s) => s.item_id)),
  );
  const prepared = input.items.map((item, index) => {
    const at = options.at(index);
    if (
      item.reference_only !== undefined &&
      (item.reference_only !== true ||
        !product.review_required ||
        input.producer_job_id === null ||
        options.action !== "ITEM_CREATE")
    )
      throw issuesError("VALIDATION_FAILED", [
        issue([...at, "reference_only"], "NOT_ALLOWED", "仅要求审核的产品可通过生产任务创建参考件"),
      ]);
    const attributes = checkAttributes(product, item.attributes);
    attributeIssues.push(...under([...at, "attributes"], attributes.issues));
    mediaIssues.push(...under(at, checkMedia(product, item)));
    const sources = checkSources(product, item.sources, found);
    sourceIssues.push(...under([...at, "sources"], sources.issues));
    const row: NewItemRow = {
      id: newId(),
      review_status: item.reference_only ? "REFERENCE" : "PENDING",
      game_id: input.game_id,
      product_id: input.product_id,
      attributes: attributes.values,
      content: item.content,
      report: item.report,
      recommended: item.recommended,
      producer_job_id: input.producer_job_id,
      import_key: options.import_key,
    };
    return { row, links: sources.links };
  });
  if (attributeIssues.length > 0) throw issuesError("ITEM_ATTRIBUTE_INVALID", attributeIssues);
  if (mediaIssues.length > 0) throw issuesError("MEDIA_TYPE_NOT_ALLOWED", mediaIssues);
  if (sourceIssues.length > 0) throw issuesError("VALIDATION_FAILED", sourceIssues);

  // 2. Items and sources, then their grade under the locked rules (sources first: conditions may follow them); PENDING
  //    while the runtime ladder no longer fits the code (ADR-0023 §4).
  await deps.items.insert(
    tx,
    prepared.map((p) => p.row),
    prepared.flatMap((p) => p.links.map((link) => ({ ...link, item_id: p.row.id }))),
  );
  const ids = prepared.map((p) => p.row.id);
  const grades = await deps.items.grade(tx, ids, grading);

  // 3. The files are referenced now; a ledger row reclaimed meanwhile means the object is gone too.
  const files = [
    ...new Set(prepared.flatMap((p) => [p.row.content.sha256, ...(p.row.report ? [p.row.report.sha256] : [])])),
  ];
  const missing = await deps.ledger.markReferenced(tx, files.sort());
  if (missing.length > 0)
    throw new AppError("ITEM_CONTENT_MISSING", {
      detail: `原件台账已回收：${missing.join(", ")}；重新生成并登记后再建件`,
    });

  for (const { row, links } of prepared) {
    const grade = grades.get(row.id);
    if (grade === undefined) throw new Error(`Item ${row.id} was not graded`);
    const title = row.attributes[product.title_attribute];
    await deps.audit.record(tx, {
      object: { kind: "ITEM", id: row.id, name: typeof title === "string" ? title : row.id },
      action: options.action,
      after: auditSnapshot(row, grade, links),
    });
  }
  return ids;
}
