// The integration page's URL state (ADR-0031 §2): the tab and the open object (`job-type:<type>` or `product:<id>`).
// An invalid value falls back to the default instead of failing the page.
import { z } from "zod";

export const TABS = ["job-types", "products"] as const;
export type IntegrationTab = (typeof TABS)[number];

export const integrationSearch = z.object({
  tab: z.enum(TABS).optional().catch(undefined),
  open: z
    .string()
    .regex(/^(job-type|product):.+$/)
    .optional()
    .catch(undefined),
});
