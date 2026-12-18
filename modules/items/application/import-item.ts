// Importing one item (I11; CLI, tests and seeds; ADR-0024 §1, ADR-0018 §1–§3, ADR-0009). Three steps the route runs in
// order: `prepareImport` (checks and ledger registration, own transaction, committed) → writing the objects → `commitImport`
// (the import key, then creation under the same lock order as production). The import key is a business key: the same
// key with the same content returns the existing item, with other content 409. `MEASURED` attributes come only from the
// product's `measure_content` (ADR-0042 §1): a client that sends one is refused, and the key compares what the client
// gave (`GIVEN` attributes, files, sources), not the readings, which a newer measure may change.

import type { AudioService } from "@erp4/mod-audio";
import type { ImagesService } from "@erp4/mod-images";
import { AppError, type BlobRef, sha256Hex, type Tx } from "@erp4/platform";
import {
  checkAttributes,
  type ProductDeclaration,
  REPORT_MEDIA_TYPE,
  ReportDocumentSchema,
  reportAudioEvidenceIds,
  reportEvidenceIds,
  reportProblems,
} from "@erp4/sdk";
import { canonicalJson } from "../domain/digest.ts";
import { under } from "../domain/issues.ts";
import { activeProduct, type CreateDeps, checkMedia, createItemsIn } from "./create-items.ts";
import type { ItemRecord } from "./ports.ts";
import { issuesError } from "./problems.ts";

export interface UploadedFile {
  readonly bytes: Uint8Array;
  readonly media_type: string;
}

export interface ImportRequest {
  readonly game_id: string;
  readonly metadata: {
    readonly product_id: string;
    readonly attributes: Readonly<Record<string, unknown>>;
    readonly sources: readonly { readonly role: string; readonly position: number | null; readonly item_id: string }[];
    readonly import_key: string;
  };
  readonly content: UploadedFile;
  readonly report: UploadedFile | null;
}

export interface PreparedImport {
  /** What the item is created with: the given attributes plus the measured ones. */
  readonly attributes: Readonly<Record<string, unknown>>;
  /** The product's `MEASURED` attribute names (left out when comparing with an existing item). */
  readonly measured: readonly string[];
  readonly content: BlobRef;
  readonly report: BlobRef | null;
  /** Evidence the report references: pinned with the item; evidence of this game that is gone refuses the import. */
  readonly evidence: readonly string[];
  /** Audio evidence the report references (AUDIO blocks): pinned the same way, by the audio module. */
  readonly audio_evidence: readonly string[];
}

/** Creation plus the evidence pins of an imported report (ADR-0018 §4). */
export interface ImportDeps extends CreateDeps {
  readonly images: Pick<ImagesService, "pinEvidence">;
  readonly audio: Pick<AudioService, "pinEvidence">;
}

const refOf = (file: UploadedFile): BlobRef => ({
  sha256: sha256Hex(file.bytes),
  size_bytes: file.bytes.byteLength,
  media_type: file.media_type,
});

/**
 * The attributes the client may not send: the `MEASURED` ones (read from the content) and the `PRODUCED` ones (written
 * by the producing Job, ADR-0023 §1); `read` are the ones the server-side reading supplies, `required` the required of those.
 */
function measuredOf(declaration: ProductDeclaration): { names: string[]; read: string[]; required: string[] } {
  const measured = declaration.attributes.filter((a) => a.source === "MEASURED");
  const forbidden = declaration.attributes.filter((a) => a.source !== "GIVEN");
  return {
    names: forbidden.map((a) => a.name),
    read: measured.map((a) => a.name),
    required: measured.filter((a) => a.required).map((a) => a.name),
  };
}

/**
 * Checks what can be checked without the store (product, attribute types, media types, the game's content check),
 * reads the `MEASURED` attributes from the content and registers the files in the ledger. Commit before writing the
 * objects.
 */
export async function prepareImport(tx: Tx, deps: CreateDeps, request: ImportRequest): Promise<PreparedImport> {
  const game = deps.catalogs.game(request.game_id);
  const catalog = await deps.catalogs.load(tx, request.game_id);
  const product = activeProduct(catalog, request.metadata.product_id);
  const declaration = game.products.find((p) => p.id === product.id) as ProductDeclaration;
  const forbiddenRoles = new Set(declaration.sources?.filter((s) => s.production_only).map((s) => s.role));
  const invalidSources = request.metadata.sources.flatMap((source, i) =>
    forbiddenRoles.has(source.role)
      ? [
          {
            path: ["metadata", "sources", i, "role"],
            code: "NOT_ALLOWED" as const,
            message: "该来源只能由生产任务绑定",
          },
        ]
      : [],
  );
  if (invalidSources.length) throw issuesError("ITEM_ATTRIBUTE_INVALID", invalidSources);
  const measured = measuredOf(declaration);
  const sent = measured.names.filter((name) => Object.hasOwn(request.metadata.attributes, name));
  if (sent.length > 0)
    throw issuesError(
      "ITEM_ATTRIBUTE_INVALID",
      sent.map((name) => ({
        path: ["metadata", "attributes", name],
        code: "NOT_ALLOWED",
        message: "由服务端从原件量出或由产件 Job 写入，不能传",
      })),
    );
  if (declaration.measure_content === undefined && measured.required.length > 0)
    throw issuesError("ITEM_ATTRIBUTE_INVALID", [
      {
        path: ["metadata", "product_id"],
        code: "NOT_ALLOWED",
        message: `产品 ${product.id} 的量出属性（${measured.required.join("、")}）只由产件给出，不能导入`,
      },
    ]);
  const givenSpec = { attributes: product.attributes.filter((a) => !measured.names.includes(a.name)) };
  const given = checkAttributes(givenSpec, request.metadata.attributes);
  if (given.issues.length > 0)
    throw issuesError("ITEM_ATTRIBUTE_INVALID", under(["metadata", "attributes"], given.issues));
  const files = { content: refOf(request.content), report: request.report === null ? null : refOf(request.report) };
  const media = checkMedia(product, files);
  if (media.length > 0) throw issuesError("MEDIA_TYPE_NOT_ALLOWED", media);
  const problems = declaration.validate_content?.(request.content.bytes, given.values) ?? [];
  if (problems.length > 0) throw new AppError("ITEM_CONTENT_INVALID", { detail: problems.join("；") });
  const read = measureContent(declaration, request.content.bytes, measured.read);
  const derived = declaration.derive_produced?.(given.values) ?? {};
  const produced = declaration.attributes.filter((a) => a.source === "PRODUCED").map((a) => a.name);
  const stray = Object.keys(derived).filter((name) => !produced.includes(name));
  if (stray.length > 0)
    throw new Error(`derive_produced of ${declaration.id} wrote non-PRODUCED attributes: ${stray.join(", ")}`);
  const attributes = checkAttributes(product, { ...given.values, ...read, ...derived });
  // A reading the product's declaration refuses says something about the content, not about what the client sent.
  if (attributes.issues.length > 0)
    throw new AppError("ITEM_CONTENT_INVALID", {
      detail: attributes.issues.map((i) => `${i.path.join(".")}：${i.message}`).join("；"),
    });
  let evidence: string[] = [];
  let audioEvidence: string[] = [];
  if (request.report !== null && request.report.media_type === REPORT_MEDIA_TYPE) {
    const invalid = reportProblems(request.report.bytes);
    if (invalid.length > 0) throw new AppError("ITEM_REPORT_INVALID", { detail: invalid.join("；") });
    const document = ReportDocumentSchema.parse(JSON.parse(new TextDecoder().decode(request.report.bytes)));
    evidence = reportEvidenceIds(document);
    audioEvidence = reportAudioEvidenceIds(document);
  }
  for (const file of [files.content, ...(files.report === null ? [] : [files.report])])
    await deps.ledger.register(tx, file.sha256, file.size_bytes);
  return { attributes: attributes.values, measured: measured.names, ...files, evidence, audio_evidence: audioEvidence };
}

/** The product's reading of the content; reading anything but a MEASURED attribute is a bug of the game. */
export function measureContent(
  declaration: ProductDeclaration,
  bytes: Uint8Array,
  names: readonly string[],
): Readonly<Record<string, unknown>> {
  const read = declaration.measure_content?.(bytes) ?? {};
  const stray = Object.keys(read).filter((name) => !names.includes(name));
  if (stray.length > 0)
    throw new Error(`measure_content of ${declaration.id} read non-MEASURED attributes: ${stray.join(", ")}`);
  return read;
}

const withoutKeys = (values: Readonly<Record<string, unknown>>, keys: readonly string[]) =>
  Object.fromEntries(Object.entries(values).filter(([key]) => !keys.includes(key)));

/** Whether an existing item is what this request would create. */
function sameImport(
  existing: ItemRecord,
  sources: readonly { role: string; position: number; source_item_id: string }[],
  request: ImportRequest,
  prepared: PreparedImport,
  position: (role: string, position: number | null) => number,
): boolean {
  const asked = request.metadata.sources
    .map((s) => ({ role: s.role, position: position(s.role, s.position), source_item_id: s.item_id.toLowerCase() }))
    .sort((a, b) => canonicalJson(a).localeCompare(canonicalJson(b)));
  const stored = [...sources]
    .map((s) => ({ role: s.role, position: s.position, source_item_id: s.source_item_id }))
    .sort((a, b) => canonicalJson(a).localeCompare(canonicalJson(b)));
  return (
    existing.product_id === request.metadata.product_id &&
    canonicalJson(withoutKeys(existing.attributes, prepared.measured)) ===
      canonicalJson(withoutKeys(prepared.attributes, prepared.measured)) &&
    canonicalJson(existing.content) === canonicalJson(prepared.content) &&
    canonicalJson(existing.report) === canonicalJson(prepared.report) &&
    canonicalJson(stored) === canonicalJson(asked)
  );
}

/** Creates the item, or returns the one the key already names (`created: false`). */
export async function commitImport(
  tx: Tx,
  deps: ImportDeps,
  request: ImportRequest,
  prepared: PreparedImport,
): Promise<{ id: string; created: boolean }> {
  const { game_id } = request;
  const { import_key, product_id } = request.metadata;
  await deps.items.lockImportKey(tx, game_id, import_key);
  const existing = await deps.items.byImportKey(tx, game_id, import_key);
  if (existing !== undefined) {
    const catalog = await deps.catalogs.load(tx, game_id);
    const product = catalog.product(existing.product_id);
    const position = (role: string, p: number | null) =>
      product?.sources.find((s) => s.role === role)?.many === null ? 0 : (p ?? 0);
    const sources = await deps.items.sourcesOf(tx, [existing.id]);
    if (!sameImport(existing, sources, request, prepared, position))
      throw new AppError("IMPORT_KEY_CONFLICT", { detail: `导入键 ${import_key} 已用于件 ${existing.id}` });
    return { id: existing.id, created: false };
  }
  // Same lock order as production: the ladder row first, then the source items (FOR SHARE: no source can be deleted
  // before this commits; production locked its inputs at admission instead), then creation.
  await deps.ladders.lockShare(tx, game_id, product_id);
  await deps.items.lockAlive(
    tx,
    game_id,
    request.metadata.sources.map((s) => s.item_id.toLowerCase()),
  );
  const [id] = await createItemsIn(
    tx,
    deps,
    {
      game_id,
      product_id,
      producer_job_id: null,
      items: [
        {
          attributes: prepared.attributes,
          content: prepared.content,
          report: prepared.report,
          sources: request.metadata.sources.map((s) => ({ ...s, item_id: s.item_id.toLowerCase() })),
          recommended: false,
        },
      ],
    },
    { at: () => ["metadata"], action: "ITEM_IMPORT", import_key },
  );
  if (id === undefined) throw new Error("Import created no item");
  // Lock order as production: items, then evidence.
  const missing = [
    ...(await deps.images.pinEvidence(tx, game_id, id, prepared.evidence)),
    ...(await deps.audio.pinEvidence(tx, game_id, id, prepared.audio_evidence)),
  ];
  if (missing.length > 0)
    throw new AppError("ITEM_REPORT_INVALID", { detail: `报告引用的证据不存在：${missing.join("、")}` });
  return { id, created: true };
}
