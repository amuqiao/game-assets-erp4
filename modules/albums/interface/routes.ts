// A1–A4, A6–A12, A14, A16–A19 (ADR-0040 §2.5) and the registry lists G6 / G7 (tag `games`, owned here because the
// platform's `recommended_first` and generic ZIP exporter are albums', ADR-0012 §2). Routes parse, refuse an unknown
// game before opening a transaction, open it and call the use cases; head responses carry the head's ETag. The two
// object actions (A14 `:allocate`, A17 `:export`) answer 202 + Job, a same-key replay 200 + `Idempotency-Replayed`.

import { JobSchema } from "@erp4/jobs";
import { ItemRow } from "@erp4/mod-items";
import {
  clientHeaders,
  collectionMethodPath,
  customMethodPath,
  type Database,
  defineRoute,
  type FrozenRegistry,
  type ModuleRoute,
  type Page,
  type PageQuery,
  pageOf,
  pageParams,
  problemResponses,
  type Tx,
  VALIDATION_PASSED,
  ValidationPassed,
  validateOnlyParam,
} from "@erp4/platform";
import { z } from "zod";
import {
  Album,
  AlbumCells,
  AlbumRow,
  Allocator,
  Exporter,
  ManifestApplied,
  type ManifestDiff,
  Placement,
  type RemovedCell,
} from "../contract/schemas.ts";
import type { SubmissionOutcome } from "./jobs.ts";
import {
  AlbumCandidateQuery,
  AlbumCopy,
  AlbumCreation,
  AlbumListQuery,
  AlbumPatch,
  AllocationRequest,
  allocateHeaders,
  CellChanges,
  ChangedCells,
  ExportRequest,
  exportHeaders,
  ifMatchHeaders,
  ManifestApplication,
  ManifestCheck,
  PlacementQuery,
  PlanApplication,
  SlotsCheck,
  SlotsUpdate,
} from "./schemas.ts";

const TAG = "albums";
const ALBUMS = "/api/games/:game_id/albums";
const gameParams = z.strictObject({ game_id: z.string() });
const albumParams = z.strictObject({ game_id: z.string(), album_id: z.string() });
const validateOnlyQuery = z.strictObject({ validate_only: validateOnlyParam });
const MERGE_PATCH = "application/merge-patch+json";

/** The head of an album and its entity tag. */
export interface Head {
  readonly view: Album;
  readonly etag: string;
}

/** The use cases the routes call (bound to the store by module.ts; http tests pass fakes). */
export interface AlbumsUseCases {
  /** Throws GAME_NOT_FOUND before any transaction is opened. */
  requireGame(gameId: string): void;
  list(tx: Tx, gameId: string, query: z.output<typeof AlbumListQuery>): Promise<Page<AlbumRow>>;
  create(tx: Tx, gameId: string, body: z.output<typeof AlbumCreation>): Promise<Head>;
  get(tx: Tx, gameId: string, albumId: string): Promise<Head>;
  rename(tx: Tx, gameId: string, albumId: string, ifMatch: string | undefined, name: string): Promise<Head>;
  remove(tx: Tx, gameId: string, albumId: string, ifMatch: string | undefined): Promise<void>;
  setSlots(
    tx: Tx,
    gameId: string,
    albumId: string,
    input: { ifMatch: string | undefined; validateOnly: boolean; slots: z.output<typeof SlotsUpdate>["slots"] },
  ): Promise<{ kind: "CHECKED"; removed: RemovedCell[] } | { kind: "WRITTEN"; head: Head }>;
  publish(
    tx: Tx,
    gameId: string,
    albumId: string,
    ifMatch: string | undefined,
    key: string | undefined,
  ): Promise<Head | Extract<SubmissionOutcome, { kind: "ADMITTED" }>>;
  withdraw(tx: Tx, gameId: string, albumId: string, ifMatch: string | undefined): Promise<Head>;
  copy(tx: Tx, gameId: string, albumId: string, name: string | undefined): Promise<Head>;
  applyManifest(
    tx: Tx,
    gameId: string,
    request: z.output<typeof ManifestApplication>,
    validateOnly: boolean,
  ): Promise<
    | { kind: "CHECKED"; digest: string; diff: z.output<typeof ManifestDiff> }
    | { kind: "WRITTEN"; head: Head; digest: string; diff: z.output<typeof ManifestDiff>; created: boolean }
  >;
  cells(tx: Tx, gameId: string, albumId: string): Promise<z.output<typeof AlbumCells>>;
  setCells(
    tx: Tx,
    gameId: string,
    albumId: string,
    changes: z.output<typeof CellChanges>["changes"],
    validateOnly: boolean,
  ): Promise<z.output<typeof ChangedCells>>;
  placements(tx: Tx, gameId: string, query: z.output<typeof PlacementQuery>): Promise<Page<z.output<typeof Placement>>>;
  candidates(
    tx: Tx,
    gameId: string,
    albumId: string,
    query: z.output<typeof AlbumCandidateQuery>,
  ): Promise<Page<z.output<typeof ItemRow>>>;
  allocate(
    tx: Tx,
    gameId: string,
    albumId: string,
    input: {
      ifMatch: string | undefined;
      idempotencyKey: string | undefined;
      validateOnly: boolean;
      body: z.output<typeof AllocationRequest>;
    },
  ): Promise<SubmissionOutcome>;
  applyPlan(
    tx: Tx,
    gameId: string,
    albumId: string,
    input: { ifMatch: string | undefined; validateOnly: boolean; jobId: string },
  ): Promise<{ kind: "CHECKED" } | { kind: "WRITTEN"; head: Head }>;
  exportAlbum(
    tx: Tx,
    gameId: string,
    albumId: string,
    input: {
      idempotencyKey: string | undefined;
      format: string | undefined;
      imageExport?: z.output<typeof ExportRequest>["image_export"];
    },
  ): Promise<SubmissionOutcome>;
  /** G6 / G7: registry reads, no transaction. */
  allocators(gameId: string, page: PageQuery): Page<z.output<typeof Allocator>>;
  exporters(gameId: string, page: PageQuery): Page<z.output<typeof Exporter>>;
}

export interface AlbumsRouteDeps {
  readonly registry: Pick<FrozenRegistry, "game">;
  readonly database: Pick<Database, "transaction">;
  readonly useCases: AlbumsUseCases;
}

const json = <S extends z.ZodType>(description: string, schema: S) => ({
  description,
  content: { "application/json": { schema } },
});

export function albumsRoutes(deps: AlbumsRouteDeps): ModuleRoute[] {
  const { database, useCases } = deps;
  /** Refuses an unknown game, then runs `work` in one transaction. */
  const run = <T>(gameId: string, work: (tx: Tx) => Promise<T>): Promise<T> => {
    useCases.requireGame(gameId);
    return database.transaction(work);
  };
  const location = (gameId: string, albumId: string) => `/api/games/${gameId}/albums/${albumId}`;
  const jobLocation = (gameId: string, jobId: string) => `/api/games/${gameId}/jobs/${jobId}`;

  return [
    defineRoute({
      method: "GET",
      url: ALBUMS,
      schema: {
        operationId: "listAlbums",
        tags: [TAG],
        summary: "册列表（状态、是否填满、名称、时间筛选；填充与封面批量算出）",
        params: gameParams,
        querystring: AlbumListQuery,
        response: { 200: pageOf(AlbumRow).meta({ id: "AlbumRowPage" }), ...problemResponses(404) },
      },
      handler: async (request) =>
        run(request.params.game_id, (tx) => useCases.list(tx, request.params.game_id, request.query)),
    }),
    defineRoute({
      method: "POST",
      url: ALBUMS,
      schema: {
        operationId: "createAlbum",
        tags: [TAG],
        summary: "新建册（可带册位，模板在前端展开）",
        params: gameParams,
        headers: clientHeaders,
        body: AlbumCreation,
        response: { 201: json("已创建（带 ETag 与 Location）", Album), ...problemResponses(404, 422) },
      },
      handler: async (request, reply) => {
        const gameId = request.params.game_id;
        const head = await run(gameId, (tx) => useCases.create(tx, gameId, request.body));
        return reply
          .code(201)
          .header("etag", head.etag)
          .header("location", location(gameId, head.view.id))
          .send(head.view);
      },
    }),
    defineRoute({
      method: "GET",
      url: `${ALBUMS}/:album_id`,
      schema: {
        operationId: "getAlbum",
        tags: [TAG],
        summary: "册头（名称、状态、册位结构与不依赖填充的 actions）；ETag 用于写操作，已删的册可读",
        params: albumParams,
        response: { 200: Album, ...problemResponses(404) },
      },
      handler: async (request, reply) => {
        const { game_id, album_id } = request.params;
        const head = await run(game_id, (tx) => useCases.get(tx, game_id, album_id));
        return reply.header("etag", head.etag).send(head.view);
      },
    }),
    defineRoute({
      method: "PATCH",
      url: `${ALBUMS}/:album_id`,
      schema: {
        operationId: "renameAlbum",
        tags: [TAG],
        summary: "改名（JSON Merge Patch，需 If-Match；修订号 +1）",
        params: albumParams,
        headers: ifMatchHeaders,
        body: { content: { [MERGE_PATCH]: { schema: AlbumPatch } } },
        response: { 200: Album, ...problemResponses(404, 409, 412, 428) },
      },
      handler: async (request, reply) => {
        const { game_id, album_id } = request.params;
        const { name } = request.body as z.output<typeof AlbumPatch>;
        const head = await run(game_id, (tx) =>
          useCases.rename(tx, game_id, album_id, request.headers["if-match"], name),
        );
        return reply.header("etag", head.etag).send(head.view);
      },
    }),
    defineRoute({
      method: "DELETE",
      url: `${ALBUMS}/:album_id`,
      schema: {
        operationId: "deleteAlbum",
        tags: [TAG],
        summary: "删除进回收站（需 If-Match；修订号与代次 +1）",
        params: albumParams,
        headers: ifMatchHeaders,
        response: { 204: { description: "已删除" }, ...problemResponses(404, 409, 412, 428) },
      },
      handler: async (request, reply) => {
        const { game_id, album_id } = request.params;
        await run(game_id, (tx) => useCases.remove(tx, game_id, album_id, request.headers["if-match"]));
        return reply.code(204).send();
      },
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(ALBUMS, "album_id", "set-slots"),
      schema: {
        operationId: "setAlbumSlots",
        tags: [TAG],
        summary: "设置册位（整体，数组顺序即位置）；validate_only=true 预检将移出的件",
        params: albumParams,
        querystring: validateOnlyQuery,
        headers: ifMatchHeaders,
        body: SlotsUpdate,
        response: {
          200: json(
            "已设置（Album，修订号 +1）；validate_only=true 时为预检结果（ok: true, removed）",
            z.union([SlotsCheck, Album]).meta({ unionOneOf: true }),
          ),
          ...problemResponses(404, 409, 412, 422, 428),
        },
      },
      handler: async (request, reply) => {
        const { game_id, album_id } = request.params;
        const outcome = await run(game_id, (tx) =>
          useCases.setSlots(tx, game_id, album_id, {
            ifMatch: request.headers["if-match"],
            validateOnly: request.query.validate_only,
            slots: request.body.slots,
          }),
        );
        if (outcome.kind === "CHECKED") return reply.send({ ok: true as const, removed: outcome.removed });
        return reply.header("etag", outcome.head.etag).send(outcome.head.view);
      },
    }),
    defineRoute({
      method: "POST",
      url: collectionMethodPath(ALBUMS, "apply-manifest"),
      schema: {
        operationId: "applyManifest",
        tags: [TAG],
        summary: "按槽位清单建册或更新册位（游戏仓库导出的清单；validate_only=true 只算差异与摘要）",
        params: gameParams,
        querystring: validateOnlyQuery,
        headers: clientHeaders,
        body: ManifestApplication,
        response: {
          200: json(
            "已应用（差异为空时不写库）；validate_only=true 时为预检结果（ok: true, digest, diff）",
            z.union([ManifestCheck, ManifestApplied]).meta({ unionOneOf: true }),
          ),
          201: json("已建册（带 ETag 与 Location）", ManifestApplied),
          ...problemResponses(404, 409, 422, 428),
        },
      },
      handler: async (request, reply) => {
        const gameId = request.params.game_id;
        const outcome = await run(gameId, (tx) =>
          useCases.applyManifest(tx, gameId, request.body, request.query.validate_only),
        );
        if (outcome.kind === "CHECKED")
          return reply.send({ ok: true as const, digest: outcome.digest, diff: outcome.diff });
        reply.header("etag", outcome.head.etag);
        const body = { album: outcome.head.view, digest: outcome.digest, diff: outcome.diff };
        if (!outcome.created) return reply.send(body);
        return reply.code(201).header("location", location(gameId, outcome.head.view.id)).send(body);
      },
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(ALBUMS, "album_id", "publish"),
      schema: {
        operationId: "publishAlbum",
        tags: [TAG],
        summary:
          "发布草稿。正式册 If-Match 必须为已审 /cells 的 review_digest（双引号包裹），返回发布任务。通用册使用册头 ETag",
        params: albumParams,
        headers: allocateHeaders,
        response: { 200: Album, 202: JobSchema, ...problemResponses(404, 409, 412, 422, 428) },
      },
      handler: async (request, reply) => {
        const { game_id, album_id } = request.params;
        const head = await run(game_id, (tx) =>
          useCases.publish(tx, game_id, album_id, request.headers["if-match"], request.headers["idempotency-key"]),
        );
        if ("kind" in head) {
          if (head.replayed) reply.header("idempotency-replayed", "true");
          return reply.code(202).send(head.job);
        }
        return reply.header("etag", head.etag).send(head.view);
      },
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(ALBUMS, "album_id", "withdraw"),
      schema: {
        operationId: "withdrawAlbum",
        tags: [TAG],
        summary: "撤回为草稿（需 If-Match；修订号 +1）",
        params: albumParams,
        headers: ifMatchHeaders,
        response: { 200: Album, ...problemResponses(404, 409, 412, 428) },
      },
      handler: async (request, reply) => {
        const { game_id, album_id } = request.params;
        const head = await run(game_id, (tx) => useCases.withdraw(tx, game_id, album_id, request.headers["if-match"]));
        return reply.header("etag", head.etag).send(head.view);
      },
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(ALBUMS, "album_id", "copy"),
      schema: {
        operationId: "copyAlbum",
        tags: [TAG],
        summary: "复制为新草稿（结构与件）",
        params: albumParams,
        headers: clientHeaders,
        body: AlbumCopy,
        response: { 201: json("新草稿（带 ETag 与 Location）", Album), ...problemResponses(404, 409) },
      },
      handler: async (request, reply) => {
        const { game_id, album_id } = request.params;
        const head = await run(game_id, (tx) => useCases.copy(tx, game_id, album_id, request.body.name));
        return reply
          .code(201)
          .header("etag", head.etag)
          .header("location", location(game_id, head.view.id))
          .send(head.view);
      },
    }),
    defineRoute({
      method: "GET",
      url: `${ALBUMS}/:album_id/cells`,
      schema: {
        operationId: "getAlbumCells",
        tags: [TAG],
        summary: "全部格（按顺序，≤5000，不分页）与依赖填充的 actions（发布、导出）",
        params: albumParams,
        response: { 200: AlbumCells, ...problemResponses(404) },
      },
      handler: async (request) => {
        const { game_id, album_id } = request.params;
        return run(game_id, (tx) => useCases.cells(tx, game_id, album_id));
      },
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(ALBUMS, "album_id", "set-cells"),
      schema: {
        operationId: "setAlbumCells",
        tags: [TAG],
        summary: "放入、替换、移出、多格清空。validate_only=true 预演，不写入，返回预计格和来源变化",
        querystring: validateOnlyQuery,
        params: albumParams,
        headers: clientHeaders,
        body: CellChanges,
        response: { 200: ChangedCells, ...problemResponses(404, 409, 422) },
      },
      handler: async (request) => {
        const { game_id, album_id } = request.params;
        return run(game_id, (tx) =>
          useCases.setCells(tx, game_id, album_id, request.body.changes, request.query.validate_only),
        );
      },
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(ALBUMS, "album_id", "allocate"),
      schema: {
        operationId: "allocateAlbum",
        tags: [TAG],
        summary: "自动分配（对象动作 Job，结果即方案）；validate_only=true 为分配前检查",
        params: albumParams,
        querystring: validateOnlyQuery,
        headers: allocateHeaders,
        body: AllocationRequest,
        response: {
          200: json(
            "validate_only=true 的检查结果（ok: true），或同一幂等键与参数的重放（Job，带 Idempotency-Replayed）",
            z.union([ValidationPassed, JobSchema]).meta({ unionOneOf: true }),
          ),
          202: json("已受理（target = ALBUM / allocate）", JobSchema),
          ...problemResponses(404, 409, 412, 422, 428),
        },
      },
      handler: async (request, reply) => {
        const { game_id, album_id } = request.params;
        const outcome = await run(game_id, (tx) =>
          useCases.allocate(tx, game_id, album_id, {
            ifMatch: request.headers["if-match"],
            idempotencyKey: request.headers["idempotency-key"],
            validateOnly: request.query.validate_only,
            body: request.body,
          }),
        );
        if (outcome.kind === "CHECKED") return reply.code(200).send(VALIDATION_PASSED);
        reply.header("location", jobLocation(game_id, outcome.job.id));
        if (outcome.replayed) return reply.code(200).header("idempotency-replayed", "true").send(outcome.job);
        return reply.code(202).send(outcome.job);
      },
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(ALBUMS, "album_id", "apply-plan"),
      schema: {
        operationId: "applyAlbumPlan",
        tags: [TAG],
        summary: "应用方案（原子，逐格核对，修订号 +1）；validate_only=true 判方案是否仍可应用",
        params: albumParams,
        querystring: validateOnlyQuery,
        headers: ifMatchHeaders,
        body: PlanApplication,
        response: {
          200: json(
            "已应用（Album）；validate_only=true 时为检查结果（ok: true）",
            z.union([ValidationPassed, Album]).meta({ unionOneOf: true }),
          ),
          ...problemResponses(404, 409, 412, 422, 428),
        },
      },
      handler: async (request, reply) => {
        const { game_id, album_id } = request.params;
        const outcome = await run(game_id, (tx) =>
          useCases.applyPlan(tx, game_id, album_id, {
            ifMatch: request.headers["if-match"],
            validateOnly: request.query.validate_only,
            jobId: request.body.job_id,
          }),
        );
        if (outcome.kind === "CHECKED") return reply.send(VALIDATION_PASSED);
        return reply.header("etag", outcome.head.etag).send(outcome.head.view);
      },
    }),
    defineRoute({
      method: "POST",
      url: customMethodPath(ALBUMS, "album_id", "export"),
      schema: {
        operationId: "exportAlbum",
        tags: [TAG],
        summary: "导出（Job；只限已发布的册，成功时 result.files[] 经 Job 下载）",
        params: albumParams,
        headers: exportHeaders,
        body: ExportRequest,
        response: {
          200: json("同一幂等键与参数的重放（Job，带 Idempotency-Replayed）", JobSchema),
          202: json("已受理（target = ALBUM / export）", JobSchema),
          ...problemResponses(404, 409, 422),
        },
      },
      handler: async (request, reply) => {
        const { game_id, album_id } = request.params;
        const outcome = await run(game_id, (tx) =>
          useCases.exportAlbum(tx, game_id, album_id, {
            idempotencyKey: request.headers["idempotency-key"],
            format: request.body.format,
            ...(request.body.image_export === undefined ? {} : { imageExport: request.body.image_export }),
          }),
        );
        if (outcome.kind === "CHECKED") throw new Error("An export is never validate_only");
        reply.header("location", jobLocation(game_id, outcome.job.id));
        if (outcome.replayed) return reply.code(200).header("idempotency-replayed", "true").send(outcome.job);
        return reply.code(202).send(outcome.job);
      },
    }),
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/album-placements",
      schema: {
        operationId: "listAlbumPlacements",
        tags: [TAG],
        summary: "件所在册位（按册 id；不含已删除的册）",
        params: gameParams,
        querystring: PlacementQuery,
        response: { 200: pageOf(Placement).meta({ id: "PlacementPage" }), ...problemResponses(404) },
      },
      handler: async (request) =>
        run(request.params.game_id, (tx) => useCases.placements(tx, request.params.game_id, request.query)),
    }),
    defineRoute({
      method: "POST",
      url: collectionMethodPath(`${ALBUMS}/:album_id/candidates`, "search"),
      schema: {
        operationId: "searchAlbumCandidates",
        tags: [TAG],
        summary: "册格候选：该产品、不在本册的在库件（推荐优先再最新；只读）",
        params: albumParams,
        headers: clientHeaders,
        body: AlbumCandidateQuery,
        response: { 200: pageOf(ItemRow).meta({ id: "CandidatePage" }), ...problemResponses(404, 422) },
      },
      handler: async (request) => {
        const { game_id, album_id } = request.params;
        return run(game_id, (tx) => useCases.candidates(tx, game_id, album_id, request.body));
      },
    }),
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/allocators",
      schema: {
        operationId: "listAllocators",
        tags: ["games"],
        summary: "分配算子（平台的推荐优先在前，游戏的按声明顺序）",
        params: gameParams,
        querystring: z.strictObject(pageParams),
        response: { 200: pageOf(Allocator).meta({ id: "AllocatorPage" }), ...problemResponses(404) },
      },
      handler: async (request) => useCases.allocators(request.params.game_id, request.query),
    }),
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/exporters",
      schema: {
        operationId: "listExporters",
        tags: ["games"],
        summary: "导出格式（平台的通用 ZIP 在前，游戏的按声明顺序）",
        params: gameParams,
        querystring: z.strictObject(pageParams),
        response: { 200: pageOf(Exporter).meta({ id: "ExporterPage" }), ...problemResponses(404) },
      },
      handler: async (request) => useCases.exporters(request.params.game_id, request.query),
    }),
  ];
}
