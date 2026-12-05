import type { components, paths } from "@erp4/api-types";
import { expectTypeOf, test } from "vitest";

// The generated types are what the workbench and the CLI compile against (ADR-0005 §1).
test("api-types exposes exactly the delivered paths, typed from the contract", () => {
  expectTypeOf<keyof paths>().toEqualTypeOf<
    | "/api/games"
    | "/api/games/{game_id}/products"
    | "/api/games/{game_id}/job-types"
    | "/api/games/{game_id}/presets"
    | "/api/games/{game_id}/error-codes"
    | "/api/games/{game_id}/jobs"
    | "/api/games/{game_id}/jobs/{job_id}"
    | "/api/games/{game_id}/jobs/{job_id}:retry"
    | "/api/games/{game_id}/jobs/{job_id}:cancel"
    | "/api/games/{game_id}/jobs/{job_id}/attempts"
    | "/api/games/{game_id}/items:search"
    | "/api/games/{game_id}/items:count"
    | "/api/games/{game_id}/items:import"
    | "/api/games/{game_id}/items/{item_id}"
    | "/api/games/{game_id}/items/{item_id}/lineage"
    | "/api/games/{game_id}/items/{item_id}/content"
    | "/api/games/{game_id}/items/{item_id}/report"
    | "/api/games/{game_id}/grade-ladders/{product_id}"
    | "/api/games/{game_id}/jobs/{job_id}/files/{name}"
    | "/api/games/{game_id}/allocators"
    | "/api/games/{game_id}/exporters"
    | "/api/games/{game_id}/albums"
    | "/api/games/{game_id}/albums/{album_id}"
    | "/api/games/{game_id}/albums/{album_id}:set-slots"
    | "/api/games/{game_id}/albums/{album_id}:publish"
    | "/api/games/{game_id}/albums/{album_id}:withdraw"
    | "/api/games/{game_id}/albums/{album_id}:copy"
    | "/api/games/{game_id}/albums/{album_id}/cells"
    | "/api/games/{game_id}/albums/{album_id}:set-cells"
    | "/api/games/{game_id}/albums/{album_id}:allocate"
    | "/api/games/{game_id}/albums/{album_id}:apply-plan"
    | "/api/games/{game_id}/albums/{album_id}:export"
    | "/api/games/{game_id}/albums/{album_id}/candidates:search"
    | "/api/games/{game_id}/album-placements"
    | "/api/games/{game_id}/image-evidence"
    | "/api/games/{game_id}/image-evidence/{evidence_id}/content"
    | "/api/games/{game_id}/image-settings"
    | "/api/games/{game_id}/players"
    | "/api/games/{game_id}/play-shares"
    | "/api/games/{game_id}/play-shares/{share_id}:revoke"
    | "/api/play/share"
    | "/api/play/content"
    | "/api/play/sources/{role}"
    | "/api/system-status"
    | "/api/openapi.json"
    // M5.
    | "/api/games/{game_id}/items:export"
    | "/api/games/{game_id}/jobs:batch-retry"
    | "/api/games/{game_id}/jobs:batch-cancel"
    | "/api/games/{game_id}/items:batch-delete"
    | "/api/games/{game_id}/items:clear"
    | "/api/games/{game_id}/grade-ladders"
    | "/api/games/{game_id}/grade-ladders/{product_id}:preview"
    | "/api/games/{game_id}/schedules"
    | "/api/games/{game_id}/schedules/{schedule_id}"
    | "/api/games/{game_id}/schedules/{schedule_id}:pause"
    | "/api/games/{game_id}/schedules/{schedule_id}:resume"
    | "/api/games/{game_id}/schedules/{schedule_id}:trigger"
    | "/api/games/{game_id}/schedules/{schedule_id}/runs"
    | "/api/games/{game_id}/text-settings"
    | "/api/games/{game_id}/trash-entries"
    | "/api/games/{game_id}/trash-entries:batch-restore"
    | "/api/games/{game_id}/trash-entries:batch-purge"
    | "/api/games/{game_id}/audit-records"
    | "/api/games/{game_id}/audit-records/export"
    | "/api/games/{game_id}/audit-settings"
    | "/api/games/{game_id}/config-issues"
    // M9.
    | "/api/games/{game_id}/tools"
    | "/api/games/{game_id}/tools/{tool_name}:call"
  >();
  expectTypeOf<components["schemas"]["AttributeType"]>().toEqualTypeOf<
    "STRING" | "INTEGER" | "DECIMAL" | "BOOLEAN" | "ENUM" | "LIST"
  >();
  expectTypeOf<components["schemas"]["Product"]["deactivated_at"]>().toEqualTypeOf<string | null>();
  expectTypeOf<components["schemas"]["AlbumState"]>().toEqualTypeOf<"DRAFT" | "PUBLISHED">();
  expectTypeOf<components["schemas"]["ImageProvider"]>().toEqualTypeOf<"OPENAI" | "FAKE">();
  expectTypeOf<components["schemas"]["PlayerUse"]>().toEqualTypeOf<"PLAY" | "PREVIEW">();
  expectTypeOf<components["schemas"]["PlayShareState"]>().toEqualTypeOf<"ACTIVE" | "EXPIRED" | "REVOKED">();
  expectTypeOf<components["schemas"]["PlayShareCreated"]["lan_url"]>().toEqualTypeOf<string | null>();
  expectTypeOf<components["schemas"]["ImageSettings"]["provider"]>().toEqualTypeOf<"OPENAI" | "FAKE" | null>();
  expectTypeOf<components["schemas"]["CellConflict"]["reason_code"]>().toEqualTypeOf<
    | "CELL_ITEM_CHANGED"
    | "CELL_NOT_FOUND"
    | "ITEM_NOT_ELIGIBLE"
    | "ITEM_ALREADY_IN_ALBUM"
    | "PRODUCT_MISMATCH"
    | "ITEM_DELETED"
    | "PRODUCT_DEACTIVATED"
  >();
  expectTypeOf<components["schemas"]["ScheduleRunOutcome"]>().toEqualTypeOf<
    "SUBMITTED" | "SKIPPED_RUNNING" | "CONDITION_FALSE" | "REJECTED" | "MISSED" | "PAUSED" | "EXPIRED"
  >();
  expectTypeOf<components["schemas"]["JobType"]["steps"]>().toEqualTypeOf<{ key: string; title: string }[]>();
  expectTypeOf<keyof components["schemas"]["SystemStatus"]>().toEqualTypeOf<
    "database" | "object_storage" | "worker" | "play_gateway"
  >();
  expectTypeOf<NonNullable<paths["/api/games"]["get"]["parameters"]["query"]>>().toEqualTypeOf<{
    page?: number;
    page_size?: number;
  }>();
});
