// 游戏接入页的网址状态（ADR-0031 §2）：页签（Job 类型、产品、配置问题）与打开的对象（`job-type:<type>` 或
// `product:<id>`）。严格解析：值不合法或有未知键即进路由的错误页，不静默回落。
import { z } from "zod";

export const TABS = ["job-types", "products", "config-issues"] as const;
export type IntegrationTab = (typeof TABS)[number];

export const integrationSearch = z.strictObject({
  tab: z.enum(TABS).optional(),
  open: z
    .string()
    .regex(/^(job-type|product):.+$/)
    .optional(),
});
