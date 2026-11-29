// Public contract of the trash module (pure declarations): its id, errors and resource schemas. The trash has no table
// and no service: it reads the trash kinds other modules register, through the platform service `ctx.platform.trash`
// (ADR-0012 §1, ADR-0013 §2).
export const TRASH_MODULE_ID = "trash";

export { TRASH_ERRORS, type TrashErrorCode } from "./errors.ts";
export {
  RestoreBatchResult,
  RestoreOutput,
  TRASH_KINDS,
  TrashBatch,
  TrashEntry,
  type TrashKindName,
  TrashKindSchema,
} from "./schemas.ts";
