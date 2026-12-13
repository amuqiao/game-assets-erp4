// The product lifecycle (ADR-0043, G12–G15): the change plan, a confirmation (an object action that starts the
// `products.apply` Job), the recheck and a product's change history. The plan is polled while a confirmation runs; the
// entry leaves it when the Job finishes.
import type { components } from "@erp4/api-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../client.ts";
import { JOB_POLL_MS } from "./jobs.ts";

type Schemas = components["schemas"];
export type ProductPlan = Schemas["ProductPlan"];
export type PlanEntry = Schemas["ProductPlanEntry"];
export type ProductChangeRecord = Schemas["ProductChangeRecord"];

const CLIENT = { "x-client": "WORKBENCH" as const };
/** What a finished change touches: the plan, the registry, items, albums, schedules, the trash and the counts. */
const AFFECTED = [
  "product-plan",
  "products",
  "items",
  "item-counts",
  "trash-entries",
  "albums",
  "schedules",
  "product-changes",
];

export const usePlan = (gameId: string) =>
  useQuery({
    queryKey: [gameId, "product-plan"],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/product-plan", { params: { path: { game_id: gameId } } })),
    refetchInterval: (q) => (q.state.data?.entries.some((e) => e.job_id !== null) ? JOB_POLL_MS : false),
  });

export const useProductChanges = (gameId: string, productId: string) =>
  useQuery({
    queryKey: [gameId, "product-changes", productId],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/games/{game_id}/products/{product_id}/changes", {
          params: { path: { game_id: gameId, product_id: productId }, query: { page: 1, page_size: 50 } },
        }),
      ),
  });

/** G13: confirms one entry (the digest of the plan the user saw) with the backfill values; answers the accepted Job. */
export function useApplyProduct(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      readonly productId: string;
      readonly planDigest: string;
      readonly backfill: Record<string, unknown> | undefined;
    }) =>
      unwrap(
        await api.POST("/api/games/{game_id}/products/{product_id}:apply", {
          params: { path: { game_id: gameId, product_id: input.productId }, header: CLIENT },
          body: {
            plan_digest: input.planDigest,
            ...(input.backfill === undefined ? {} : { backfill: input.backfill }),
          },
        }),
      ),
    onSettled: () =>
      Promise.all(AFFECTED.map((resource) => client.invalidateQueries({ queryKey: [gameId, resource] }))),
  });
}

/** G14: puts a product into the plan to be checked against the new code. */
export function useRecheckProduct(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (productId: string) =>
      unwrap(
        await api.POST("/api/games/{game_id}/products/{product_id}:recheck", {
          params: { path: { game_id: gameId, product_id: productId }, header: CLIENT },
        }),
      ),
    onSettled: () =>
      Promise.all(AFFECTED.map((resource) => client.invalidateQueries({ queryKey: [gameId, resource] }))),
  });
}
