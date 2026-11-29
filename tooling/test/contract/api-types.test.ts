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
    | "/api/system-status"
    | "/api/openapi.json"
  >();
  expectTypeOf<components["schemas"]["AttributeType"]>().toEqualTypeOf<
    "STRING" | "INTEGER" | "DECIMAL" | "BOOLEAN" | "ENUM" | "LIST"
  >();
  expectTypeOf<components["schemas"]["Product"]["deactivated_at"]>().toEqualTypeOf<string | null>();
  expectTypeOf<NonNullable<paths["/api/games"]["get"]["parameters"]["query"]>>().toEqualTypeOf<{
    page?: number;
    page_size?: number;
  }>();
});
