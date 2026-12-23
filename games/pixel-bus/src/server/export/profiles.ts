// 导出档案（B2-0013 §2）：每个对接方一份，写在 `data/export-profiles.json`。档案只选清单带哪些元数据字段（字段目录
// `MANIFEST_FIELDS`）、附不附解法与规则核对向量；关卡文件的内容固定，不随档案变。严格读取，装配时一次报全。
import { readFileSync } from "node:fs";
import { z } from "@erp4/sdk";
import { MANIFEST_FIELD_KEYS, type ManifestFieldKey } from "./fields.ts";

export interface ExportProfile {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  /** 清单条目里的元数据字段，按字段目录顺序输出（与这里的书写顺序无关）。 */
  readonly manifest: readonly ManifestFieldKey[];
  /** 附每关原件 `pixel-bus-level@2`（含获胜见证）。 */
  readonly solutions: boolean;
  /** 附规则核对向量（沿见证回放，含见证；只在 `solutions` 时可开）。 */
  readonly rule_vectors: boolean;
}

const Profile = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/, "key must be snake_case"),
  title: z.string().min(1),
  description: z.string().min(1),
  manifest: z.array(z.enum(MANIFEST_FIELD_KEYS)).refine((keys) => new Set(keys).size === keys.length, {
    message: "manifest fields repeat",
  }),
  solutions: z.boolean(),
  rule_vectors: z.boolean(),
});

const Profiles = z.strictObject({ profiles: z.array(Profile).min(1) }).superRefine(({ profiles }, issue) => {
  const keys = profiles.map((p) => p.key);
  if (new Set(keys).size !== keys.length) issue.addIssue({ code: "custom", message: "profile keys repeat" });
  profiles.forEach((p, i) => {
    if (p.rule_vectors && !p.solutions)
      issue.addIssue({
        code: "custom",
        path: ["profiles", i, "rule_vectors"],
        message: "rule vectors carry the witness; they need solutions: true",
      });
  });
});

/** 读档案；不合格时抛出（游戏装配时即失败），消息列出全部问题。 */
export function readExportProfiles(value: unknown): readonly ExportProfile[] {
  const parsed = Profiles.safeParse(value);
  if (!parsed.success) throw new Error(`export profiles are invalid: ${z.prettifyError(parsed.error)}`);
  return parsed.data.profiles;
}

export const EXPORT_PROFILES: readonly ExportProfile[] = readExportProfiles(
  JSON.parse(readFileSync(new URL("../data/export-profiles.json", import.meta.url), "utf8")),
);
