// 新建生产's URL state (ADR-0033 预填 through the URL): the product, the Job type, a preset to start from, or a Job whose
// parameters to start from (以此参数再生产), or a piece of evidence to pick again (用它重选: the type's evidence parameter
// prefilled), or a schedule to change (定时详情's 修改: the same form, opened with that schedule). Parsed strictly: an
// unknown key or a malformed value is an error page.
import { z } from "zod";

export const newProductionSearch = z.strictObject({
  from_item: z.uuid().optional(),
  product: z.string().min(1).optional(),
  option: z.string().min(1).optional(),
  type: z.string().min(1).optional(),
  preset: z.string().min(1).optional(),
  from_job: z
    .string()
    .regex(/^[0-9a-f-]{36}$/)
    .optional(),
  evidence: z
    .string()
    .regex(/^[0-9a-f-]{36}$/)
    .optional(),
  schedule: z
    .string()
    .regex(/^[0-9a-f-]{36}$/)
    .optional(),
});

export type NewProductionSearch = z.output<typeof newProductionSearch>;
