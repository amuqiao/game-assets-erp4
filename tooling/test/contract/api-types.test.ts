import type { components, paths } from "@erp4/api-types";
import { expectTypeOf, test } from "vitest";

// 生成的类型是工作台与 CLI 编译所依（ADR-0005 §1）。路径集合与各 schema 的取值不在这里列：它们就是 openapi.json，
// 漂移测试逐字比对（ADR-0005 §2）。这里只守 openapi-typescript 的生成方式：枚举成字面量联合而不是 string、
// 可空字段带 null、查询参数可选且是 number。抽样的字段换了就换一个，不追求覆盖、不锁取值。
type Schemas = components["schemas"];

test("api-types generates literal enums, nullable fields and optional numeric query parameters", () => {
  expectTypeOf<"DRAFT">().toExtend<Schemas["AlbumState"]>();
  expectTypeOf<string>().not.toExtend<Schemas["AlbumState"]>();
  expectTypeOf<null>().toExtend<Schemas["Product"]["deactivated_at"]>();
  expectTypeOf<string>().toExtend<Schemas["Product"]["deactivated_at"]>();
  expectTypeOf<NonNullable<paths["/api/games"]["get"]["parameters"]["query"]>>().toEqualTypeOf<{
    page?: number;
    page_size?: number;
  }>();
});
