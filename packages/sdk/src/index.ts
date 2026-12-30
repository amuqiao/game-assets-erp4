// @erp4/sdk: the only platform package games depend on. Pure declarations and types; no platform implementation.
export { z } from "zod";
export { allocateByCurve, allocationSelectors, curveAllocator, curveSelectors, EMPTY_REASONS } from "./allocation.ts";
export {
  type AssetContract,
  type ContractDefinition,
  type ContractSelection,
  contractPositions,
  contractProblems,
  defineAssetContract,
} from "./asset-contract.ts";
export type {
  AttributeConstraints,
  AttributeDeclaration,
  AttributeScalar,
  AttributeValue,
  AttributeValues,
  EnumValue,
} from "./attributes.ts";
export { AUDIO_LOOP_LIMITS, AudioDeliverySpec, AudioSlotSpec, audioSlotConditions } from "./audio-contract.ts";
export { type AudioDesign, AudioDesignSchema, audioActivation, checkAudioDesign } from "./audio-design.ts";
export {
  type AttributeCheckSpec,
  type AttributeIssue,
  type AttributeIssueCode,
  type CheckedAttributes,
  checkAttributes,
  type StoredValue,
  textLength,
} from "./check-attributes.ts";
export { choice } from "./choice.ts";
export {
  type AudioModelNeeds,
  type ChildOutcome,
  type ChildrenOutcome,
  type ComputeTask,
  defineComputeTask,
  type Evidence,
  type GameContext,
  type GameLogger,
  type InputItem,
  type OrchestrationContext,
} from "./context.ts";
export {
  type CandidateSelector,
  type CurveDeclaration,
  type CurveItem,
  type CurveRange,
  type CurveRow,
  curveRowAt,
  matchesRow,
  meetsRow,
  type RangeMiss,
  rangeMisses,
} from "./curves.ts";
export * from "./enums.ts";
export { defineErrors, type GameErrorDeclaration, GameFailure, isGameFailure } from "./errors.ts";
export {
  EXPORT_FILE_NAME_MAX,
  EXPORT_FILE_TYPES,
  type ExportFileProblem,
  exportFileProblems,
  zipEntryProblems,
} from "./files.ts";
export {
  defineGame,
  type GameDeclaration,
  jobProductIds,
  type ProductionMethod,
  type StudioDeclaration,
  type StudioPageDeclaration,
} from "./game.ts";
export { JobExampleSchema } from "./job-examples.ts";
export {
  type AnyJobDeclaration,
  type BatchJobDeclaration,
  type BatchRanking,
  type CompositeJobDeclaration,
  defineJob,
  type JobDeclaration,
  type JobExample,
  type ModelBuilderDeclaration,
  type PlainJobDeclaration,
  type ProducedFile,
  type ProducedItem,
  type ProductionJobDeclaration,
  type ProductionOutput,
  type RetryPolicy,
} from "./jobs.ts";
export {
  canonicalJson,
  type ManifestSlot,
  PACK_KEY,
  SLOT_MANIFEST_FORMAT,
  SLOT_NAME_MAX,
  type SlotManifest,
  slotManifestDigest,
} from "./manifest.ts";
export { modelAsset } from "./model-asset.ts";
export { gameErrorPrefix, jobNamespace } from "./naming.ts";
export {
  type AllocationCandidate,
  type AllocationCell,
  type AllocationInput,
  type AllocationOutput,
  type AllocatorDeclaration,
  defineAllocator,
  defineExporter,
  definePlayer,
  definePreference,
  definePreset,
  defineSchedule,
  type EmptyReason,
  type ExporterDeclaration,
  type ExportFile,
  type ExportOutput,
  type ExportProblem,
  type ExportSnapshot,
  type ExportSnapshotItem,
  type ExportSnapshotSource,
  type PlayerDeclaration,
  type PreferenceDeclaration,
  type PresetDeclaration,
  type RankedCandidate,
  type ScheduleDeclaration,
} from "./operators.ts";
export {
  type AttachedInputRole,
  attachedInputRoles,
  batchParams,
  compositeInputRoles,
  entryPlatformParams,
  productionParams,
  RECOMMEND_MAX,
} from "./platform-params.ts";
export { type ProductionAxis, ProductionAxisSchema } from "./production-axis.ts";
export {
  ANCHOR_PATTERN,
  type Anchor,
  type Condition,
  type ContentField,
  type ContentFrames,
  type ContentMeasurer,
  type ContentNineSlice,
  type ContentValidator,
  DEFAULT_CONTENT_MAX_BYTES,
  type DeliveryExtensions,
  type DeliveryItem,
  type DeliveryMapping,
  type DeliveryOutput,
  type DeliveryProblem,
  type DeliverySlot,
  defineProduct,
  defineSlotSpec,
  formatAnchor,
  type GradeDeclaration,
  hasProductGrades,
  type ItemMedia,
  type ProducedDeriver,
  type ProductDeclaration,
  parseAnchor,
  type SlotSpecDeclaration,
  type SourceDeclaration,
} from "./products.ts";
export { audioEvidenceRef, evidenceRef, gradeRef, itemRef, type RefMeta, X_REF } from "./refs.ts";
export {
  type AnyRegistry,
  type ContractStage,
  defineRegistry,
  type Entry,
  type EntryFn,
  type EntryInfo,
  isRegistry,
  REGISTRY_NAME_MAX,
  type Registry,
  type RegistryContract,
  RegistryContractError,
  type RegistryContractHandle,
  RegistryDefinitionError,
  registryContract,
} from "./registry.ts";
export { decodeRenderRecipe, RenderRecipeContent } from "./render-recipe.ts";
export {
  AUDIO_LIMITS,
  CHART_LIMITS,
  HEATMAP_LIMITS,
  IMAGES_LIMITS,
  type ReportBlock,
  ReportBlockSchema,
  type ReportDocument,
  ReportDocumentSchema,
  reportAudioEvidenceIds,
  reportEvidenceIds,
  reportProblems,
} from "./report.ts";
export { type JsonSchema, jsonSchemaOf } from "./schema.ts";
export {
  type AnyToolDeclaration,
  defineTool,
  invokeTool,
  TOOL_EXTERNAL_NAME_MAX,
  type ToolDeclaration,
  type ToolInvocation,
  toolExternalName,
} from "./tools.ts";
export {
  type AlbumsUpgrade,
  defineUpgrade,
  type ItemsUpgrade,
  type PublishedSlotSpec,
  type RenderRecipe,
  type UpgradeContext,
  type UpgradeDeclaration,
} from "./upgrade.ts";
