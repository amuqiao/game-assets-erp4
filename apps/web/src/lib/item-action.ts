import { z } from "zod";
import type { JobType } from "../api/queries/games.ts";
import type { Item } from "../api/queries/items.ts";

const action = z.strictObject({ product: z.string(), input: z.string(), sources: z.array(z.string()) });
export function itemAction(job: JobType) {
  const declaration = job.params_schema["x-item-action"];
  if (job.visibility !== "PUBLIC" || declaration === undefined) return null;
  return action.parse(declaration);
}
export function actionParams(config: z.output<typeof action>, item: Item) {
  if (item.deleted_at !== null || config.product !== item.product_id) return null;
  const inputs: Record<string, string> = { [config.input]: item.id };
  for (const role of config.sources) {
    const matched = item.sources.filter((s) => s.role === role);
    const source = matched[0];
    if (matched.length !== 1 || !source || source.missing || !source.item || source.item.purged) return null;
    inputs[role] = source.item.id;
  }
  return inputs;
}
