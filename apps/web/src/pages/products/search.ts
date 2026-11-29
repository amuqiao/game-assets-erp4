// 产品与档位's URL state (ADR-0031 §2): the view and the open product. Registry data is filtered locally, so there is
// nothing else to keep. Parsed strictly.
import { z } from "zod";

export const productsSearch = z.strictObject({
  view: z.enum(["table", "card"]).optional(),
  open: z
    .string()
    .regex(/^product:.+$/)
    .optional(),
});

export type ProductsSearch = z.output<typeof productsSearch>;
