// 确认一条计划条目（ADR-0043 §5）：先看清差异与件数，输入产品 id 二次确认；新增必填的 GIVEN 属性可回填，一个值（全部缺值件同一值）
// 或上传按件映射 JSON（`{ "<件 id>": 值 }`，须覆盖全部缺值件）。api 拒绝时（有持有者、回填不合）直接显示 problem 的标题与详情。
import { Alert, Button, Flex, Input, Modal, Typography, Upload } from "antd";
import { useState } from "react";
import { ApiError, errorTitle } from "../../api/client.ts";
import type { PlanEntry } from "../../api/queries/product-plan.ts";
import { useApplyProduct } from "../../api/queries/product-plan.ts";
import { PLAN_KIND } from "../../dicts/index.ts";

/** 新增的必填属性（差异里 `attributes.<名>` 由无到有且必填）；MEASURED 的由平台量出、PRODUCED 的由产件 Job 写入（且必为可选），都不回填。 */
export function addedRequiredGiven(entry: PlanEntry): { name: string; title: string }[] {
  return entry.changes.flatMap((c) => {
    const match = /^attributes\.([^.]+)$/.exec(c.path);
    const after = c.after as { title?: string; required?: boolean; source?: string } | null;
    if (match === null || c.before !== null || after?.required !== true || after.source !== "GIVEN") return [];
    return [{ name: match[1] as string, title: after.title ?? (match[1] as string) }];
  });
}

/** 输入框里的值：能按 JSON 读（数字、布尔、列表）就按 JSON，否则是字符串。 */
const givenValue = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
};

export function ApplyDialog({
  gameId,
  entry,
  title,
  onClose,
}: {
  readonly gameId: string;
  readonly entry: PlanEntry;
  readonly title: string;
  readonly onClose: () => void;
}) {
  const apply = useApplyProduct(gameId);
  const [typed, setTyped] = useState("");
  const [single, setSingle] = useState<Record<string, string>>({});
  const [maps, setMaps] = useState<Record<string, unknown>>({});
  const added = addedRequiredGiven(entry);
  const removed = entry.changes.flatMap((c) =>
    /^attributes\.[^.]+$/.test(c.path) && c.after === null
      ? [(c.before as { title?: string } | null)?.title ?? c.path.slice("attributes.".length)]
      : [],
  );
  const backfill = Object.fromEntries([
    ...Object.entries(single)
      .filter(([name, raw]) => raw !== "" && !(name in maps))
      .map(([name, raw]) => [name, givenValue(raw)]),
    ...Object.entries(maps),
  ]);
  const problem = apply.error instanceof ApiError ? apply.error : undefined;
  return (
    <Modal
      open
      title={`确认「${PLAN_KIND[entry.kind].title}」：${title}`}
      okText="确认并执行"
      okButtonProps={{ danger: true, disabled: typed !== entry.product_id, loading: apply.isPending }}
      cancelText="取消"
      onCancel={onClose}
      onOk={() =>
        apply.mutate(
          {
            productId: entry.product_id,
            planDigest: entry.digest,
            backfill: Object.keys(backfill).length === 0 ? undefined : backfill,
          },
          { onSuccess: onClose },
        )
      }
    >
      <Flex vertical gap="small">
        <Typography.Text>
          {entry.kind === "DELETE"
            ? "删除产品会连同它的件、档位、册里的格与定时任务一起清理，不可撤销。"
            : "不合规的件会移进回收站，且不能原样恢复。"}
        </Typography.Text>
        {removed.length > 0 ? (
          <Typography.Text>删掉的属性「{removed.join("、")}」会从全部件上清除，不能找回，件本身保留。</Typography.Text>
        ) : null}
        {added.map((a) => (
          <Flex key={a.name} gap={8} align="center">
            <Typography.Text style={{ width: 96 }}>{a.title}</Typography.Text>
            <Input
              aria-label={`回填 ${a.title}`}
              placeholder="全部缺值件用同一个值"
              disabled={a.name in maps}
              value={single[a.name] ?? ""}
              onChange={(e) => setSingle({ ...single, [a.name]: e.target.value })}
            />
            <Upload
              accept=".json"
              showUploadList={false}
              beforeUpload={async (file) => {
                setMaps({ ...maps, [a.name]: JSON.parse(await file.text()) });
                return false;
              }}
            >
              <Button>{a.name in maps ? "已选按件映射" : "按件映射 JSON"}</Button>
            </Upload>
          </Flex>
        ))}
        <Input
          aria-label="再输入一遍产品 id"
          placeholder={`再输入一遍 ${entry.product_id} 以确认`}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        {apply.isError ? (
          <Alert
            type="error"
            showIcon
            title={errorTitle(apply.error)}
            description={[problem?.detail, ...(problem?.holders.map((h) => `${h.kind} ${h.name}`) ?? [])]
              .filter((x) => x !== undefined)
              .join("；")}
          />
        ) : null}
      </Flex>
    </Modal>
  );
}
