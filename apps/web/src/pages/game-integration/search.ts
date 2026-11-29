// The integration page's URL state (ADR-0031 §2): the tab and the open object (`job-type:<type>` or `product:<id>`).
// Parsed strictly: a malformed value or an unknown key is the route's error page, not a silent fallback.
import { z } from "zod";

export const TABS = ["job-types", "products"] as const;
export type IntegrationTab = (typeof TABS)[number];

export const integrationSearch = z.strictObject({
  tab: z.enum(TABS).optional(),
  open: z
    .string()
    .regex(/^(job-type|product):.+$/)
    .optional(),
});
