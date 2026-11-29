// @erp4/sdk: the only platform package games depend on. Pure declarations and types; no platform implementation.
export { z } from "zod";
export type {
  AttributeConstraints,
  AttributeDeclaration,
  AttributeScalar,
  AttributeValue,
  AttributeValues,
  EnumValue,
} from "./attributes.ts";
export { choice } from "./choice.ts";
export {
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
export * from "./enums.ts";
export { defineErrors, type GameErrorDeclaration, GameFailure, isGameFailure } from "./errors.ts";
export { type AnyJobDeclaration, defineGame, type GameDeclaration } from "./game.ts";
export {
  type BatchJobDeclaration,
  type CompositeJobDeclaration,
  defineJob,
  type JobDeclaration,
  type PlainJobDeclaration,
  type ProducedFile,
  type ProducedItem,
  type ProductionJobDeclaration,
  type ProductionOutput,
  type RetryPolicy,
} from "./jobs.ts";
export {
  type AllocationCandidate,
  type AllocationInput,
  type AllocationOutput,
  type AllocatorDeclaration,
  defineAllocator,
  defineExporter,
  definePlayer,
  definePreference,
  definePreset,
  defineSchedule,
  type ExporterDeclaration,
  type ExportOutput,
  type ExportProblem,
  type ExportSnapshot,
  type ExportSnapshotItem,
  type PlayerDeclaration,
  type PreferenceDeclaration,
  type PresetDeclaration,
  type RankedCandidate,
  type ScheduleDeclaration,
} from "./operators.ts";
export {
  type Condition,
  type ContentValidator,
  defineProduct,
  type GradeDeclaration,
  type ProductDeclaration,
  type SourceDeclaration,
} from "./products.ts";
export { evidenceRef, gradeRef, itemRef, type RefMeta, X_REF } from "./refs.ts";
export type { ReportBlock, ReportDocument } from "./report.ts";
export { type JsonSchema, jsonSchemaOf } from "./schema.ts";
