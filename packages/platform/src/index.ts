// @erp4/platform: the shared technical foundation (ADR-0016, 0008, 0009, 0013, 0018, 0021, 0022, 0039).
// `connOf` is not here: it lives in @erp4/platform/connection, for module infrastructure/ and packages/jobs only.

export { type Audit, type AuditEntry, type BusinessSnapshot, createAudit } from "./audit/audit.ts";
export {
  type AuditRecordFilter,
  type AuditRecordOrder,
  type AuditRecordRow,
  auditRecordsAfter,
  countAuditRecords,
  deleteAuditRecordsBefore,
  listAuditRecords,
} from "./audit/queries.ts";
export {
  ConfigError,
  ENV_PREFIX,
  type Environment,
  type LoadedConfig,
  loadConfig,
  type ModuleSettingsSource,
  moduleVariable,
  type PlatformConfig,
  PlatformConfigSchema,
} from "./config/config.ts";
export {
  isPublicHost,
  lanAddresses,
  lanBindProblem,
  type NetworkInterfaces,
  publicHostProblem,
  resolvePlayHost,
} from "./config/lan-address.ts";
export {
  currentContext,
  type RequestContext,
  requireContext,
  runInContext,
  withContext,
} from "./context/request-context.ts";
export { createDatabase, type Database, type DatabaseOptions, databaseFromPool } from "./db/database.ts";
export { eachInSavepoint, type ItemOutcome, savepoint } from "./db/savepoint.ts";
export type { Tx } from "./db/tx.ts";
export { AppError, type AppErrorOptions, isAppError } from "./errors/app-error.ts";
export {
  defineErrors,
  ERROR_CODE_PATTERN,
  type ErrorDefinition,
  errorDefinitionProblems,
  isErrorStatus,
} from "./errors/definition.ts";
export { fieldErrorsFromZod, jsonPointer } from "./errors/field-errors.ts";
export { INTERNAL_ERROR, PLATFORM_ERRORS, type PlatformErrorCode } from "./errors/platform-errors.ts";
export {
  checkedExtensions,
  FAILURE_EXTENSIONS,
  HTTP_PROBLEM_EXTENSIONS,
  internalProblem,
  PROBLEM_CONTENT_TYPE,
  PROBLEM_EXTENSIONS,
  type Problem,
  type ProblemExtension,
  ProblemMappingError,
  problemOf,
} from "./errors/problem.ts";
export { createErrorRegistry, type ErrorRegistry } from "./errors/registry.ts";
export { changedSources, sourceDigests } from "./files/source-digests.ts";
export {
  BATCH_LIMIT,
  type BatchItemResult,
  BatchResult,
  batchItems,
  batchResultOf,
  batchResults,
  checkBatchLimit,
  TRASH_BATCH_LIMIT,
} from "./http/batch.ts";
export { checkIfMatch, etagOf } from "./http/etag.ts";
export { type Page, type PageQuery, pageOf, pageOffset, pageResult } from "./http/list.ts";
export { isLoopbackHost, type LocalAccessOptions, localAccessPlugin } from "./http/local-access.ts";
export { isUploadedPart, type MultipartLimits, multipartBody, type UploadedPart } from "./http/multipart.ts";
export { fixOpenApiDocument, type OpenApiInfo, registerOpenApi } from "./http/openapi.ts";
export {
  arrayParam,
  booleanParam,
  integerParam,
  PAGE_SIZE_DEFAULT,
  PAGE_SIZE_MAX,
  pageParam,
  pageParams,
  pageSizeParam,
  sortParam,
  sortValues,
} from "./http/params.ts";
export { ProblemSchema, type ProblemStatus, problemResponses } from "./http/problem-schema.ts";
export { type ProblemsOptions, problemsPlugin } from "./http/problems.ts";
export { decideRange, type RangeDecision, type RangedObject, type RangeRequest, sendRanged } from "./http/range.ts";
export { isClientKind, REQUEST_ID_PATTERN, requestContextPlugin } from "./http/request-context.ts";
export {
  clientHeaders,
  collectionMethodPath,
  customMethodPath,
  defineRoute,
  idempotencyKeyHeader,
  SCHEDULE_IDEMPOTENCY_PREFIX,
  type ZodRoute,
} from "./http/route.ts";
export { createHttpServer, fastifyOptions, type HttpServer, type HttpServerOptions } from "./http/server.ts";
export {
  VALIDATION_PASSED,
  ValidationPassed,
  validateOnlyParam,
  validateOnlyResponses,
  validationPassedWith,
} from "./http/validate-only.ts";
export { newId, shortCode } from "./ids.ts";
export {
  createLogger,
  LOG_LEVELS,
  type Logger,
  type LoggerOptions,
  type LogLevel,
  REDACT_PATHS,
} from "./logging/logger.ts";
export {
  type AnyModuleDeclaration,
  type ConfigChecker,
  type ConfigIssue,
  defineModule,
  type FrozenRegistry,
  type Holding,
  type ModuleBuild,
  type ModuleBuildContext,
  type ModuleDeclaration,
  type ModuleJobType,
  type ModuleQueue,
  type ModuleRoute,
  type ModuleSchedule,
  type PlatformBase,
  type PlatformServices,
  type ReferenceChecker,
  type References,
  type TrashEntry,
  type TrashKind,
  type TrashKinds,
  type TrashListQuery,
  type TrashRestoreOutput,
  type TrashTarget,
  type UpgradeContract,
  type UpgradeContracts,
} from "./module/define-module.ts";
export {
  EMPTY_GAME_DATA,
  type GameData,
  type GameDataCost,
  type GameDataInventory,
  type GameDataRegistry,
  gameDataProblems,
  orderGameData,
} from "./module/game-data.ts";
export {
  type CodedConfigIssue,
  type ConfigIssues,
  createPlatformRegistries,
  type PlatformRegistrations,
  type PlatformRegistries,
} from "./module/platform-registries.ts";
export * from "./shared/enums.ts";
export {
  IMAGE_REFERENCE_MEDIA_TYPE,
  IMAGE_REFERENCES_BASIS_KEY,
  type ImageReferenceGrant,
  ungrantedReferences,
} from "./shared/image-references.ts";
export { arrayFromText, booleanFromText, integerFromText } from "./shared/preprocess.ts";
export {
  ActionState,
  CellConflict,
  CellConflictReasonSchema,
  ExportProblem,
  FieldError,
  ObjectKindSchema,
  ObjectRef,
  OriginSchema,
  RequestSourceSchema,
  ScopeSchema,
} from "./shared/schemas.ts";
export {
  type BlobRef,
  blobKey,
  createS3Storage,
  type ListedObject,
  type ObjectRange,
  type ObjectStorage,
  type ObjectStream,
  type S3Storage,
  type S3StorageOptions,
  sha256Hex,
} from "./storage/object-storage.ts";
export { deterministicZip, packZip, type ZipEntry, type ZipTaskInput } from "./zip/zip.ts";
export { type ComputeRun, ZIP_TASK, zipInPool, zipTaskInput } from "./zip/zip-task.ts";
