// The `Problem` schema in the contract (ADR-0008 §1, ADR-0040 §1.3): base members, field errors and the registered
// extension members (ADR-0040 §1.5), each optional. Problems are sent as fixed JSON (problems.ts), so this schema only
// documents them; the OpenAPI rule test checks every operation declares it for its error statuses.
import { z } from "zod";
import { HTTP_PROBLEM_EXTENSIONS, PROBLEM_CONTENT_TYPE } from "../errors/problem.ts";
import { FieldError } from "../shared/schemas.ts";

const extensionMembers = Object.fromEntries(
  HTTP_PROBLEM_EXTENSIONS.map((extension) => [extension.member, extension.schema.optional()]),
);

export const ProblemSchema = z
  .strictObject({
    type: z.string(),
    title: z.string(),
    status: z.int32(),
    detail: z.string().optional(),
    code: z.string(),
    errors: z.array(FieldError).optional(),
    request_id: z.string(),
    ...extensionMembers,
  })
  .meta({ id: "Problem" });

const DESCRIPTIONS: Readonly<Record<number, string>> = {
  400: "请求不合法（INVALID_REQUEST）",
  404: "对象不存在",
  409: "状态不允许",
  410: "对象已删除或已过期",
  412: "If-Match 不符",
  413: "上传超过上限",
  416: "Range 超出对象（Content-Range: bytes */<总长>）",
  422: "参数不成立",
  428: "缺少 If-Match",
  500: "服务内部错误",
};

export type ProblemStatus = 400 | 404 | 409 | 410 | 412 | 413 | 416 | 422 | 428 | 500;

/**
 * Error responses for a route schema: `problemResponses(404)` → 400, 404 and 500 as problem+json. Every operation can
 * answer 400 (Host, X-Client, parameters) and 500, so both are always included.
 */
export function problemResponses<const S extends ProblemStatus>(...statuses: S[]) {
  const all = [...new Set<ProblemStatus>([400, ...statuses, 500])].sort((a, b) => a - b);
  return Object.fromEntries(
    all.map((status) => [
      status,
      { description: DESCRIPTIONS[status] as string, content: { [PROBLEM_CONTENT_TYPE]: { schema: ProblemSchema } } },
    ]),
  ) as Record<
    400 | 500 | S,
    { description: string; content: { [PROBLEM_CONTENT_TYPE]: { schema: typeof ProblemSchema } } }
  >;
}
