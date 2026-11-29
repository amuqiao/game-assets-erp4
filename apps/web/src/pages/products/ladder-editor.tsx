// 在产品抽屉里编辑档位阶梯（ADR-0023 §4，ADR-0036 §2 产品与档位）：档位从上到下，每档有 id（只有新档位能填；删除过的 id
// 是墓碑，不能复用）、名称和条件组（条件构建器里组间「或」、组内「且」）；档位可上移、下移、添加、删除。试算（L5）显示
// 各档新旧件数与会换档的件；保存（L3）以读到的 `ETag` 整体覆盖。保存被拒时按错误指针定位到字段：id 与名称的错误显示在
// 输入框下，条件在构建器里标红并列在该档下面（指针如 `/grades/2/groups/0/1/attribute`）；`412` 提示重新加载。
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { Alert, App, Button, Card, Flex, Input, Popconfirm, Space, Table, Tooltip, Typography } from "antd";
import { useState } from "react";
import { ApiError, errorTitle } from "../../api/client.ts";
import {
  type Grade,
  type GradeLadderPreview,
  isStaleLadder,
  type LadderHead,
  usePreviewLadder,
  useSaveLadder,
} from "../../api/queries/grade-ladders.ts";
import { ConditionBuilder } from "../../components/forms/condition-builder.tsx";
import { RESERVED_GRADES } from "../../dicts/index.ts";
import type { Condition, ConditionField, GroupsResult } from "../../lib/conditions.ts";
import { formatNumber } from "../../lib/format.ts";

/** 正在编辑的档位；`key` 只在本地（新档位的 id 会随输入变化）。 */
interface Draft {
  readonly key: string;
  readonly id: string;
  readonly title: string;
  readonly isNew: boolean;
  readonly initial: readonly (readonly Condition[])[];
  readonly groups: GroupsResult;
}

/** 保存被拒时错误指向哪里，按档位分（ADR-0008 字段级错误）。 */
interface GradeErrors {
  readonly id?: string;
  readonly title?: string;
  readonly conditions: { readonly at: readonly [number, number]; readonly message: string }[];
  readonly other: string[];
}

export interface LadderErrors {
  /** 按提交的阶梯里的档位位置。 */
  readonly grades: ReadonlyMap<number, GradeErrors>;
  /** 不指向某一档的错误（整条阶梯）。 */
  readonly ladder: string[];
}

const POINTER = /^\/grades\/(\d+)(?:\/(id|title)|\/groups\/(\d+)(?:\/(\d+))?(?:\/.*)?)?$/;

/** 把保存的 `errors[]` 分到它们指向的档位上。 */
export function ladderErrors(errors: readonly { readonly pointer: string; readonly message: string }[]): LadderErrors {
  const grades = new Map<number, GradeErrors>();
  const ladder: string[] = [];
  for (const { pointer, message } of errors) {
    const match = POINTER.exec(pointer);
    if (match === null) {
      ladder.push(message);
      continue;
    }
    const index = Number(match[1]);
    const current = grades.get(index) ?? { conditions: [], other: [] };
    if (match[2] === "id" || match[2] === "title") grades.set(index, { ...current, [match[2]]: message });
    else if (match[3] !== undefined && match[4] !== undefined)
      current.conditions.push({ at: [Number(match[3]), Number(match[4])], message });
    else current.other.push(match[3] === undefined ? message : `第 ${Number(match[3]) + 1} 组：${message}`);
    if (!grades.has(index)) grades.set(index, current);
  }
  return { grades, ladder };
}

const draftOf = (grade: Grade): Draft => ({
  key: crypto.randomUUID(),
  id: grade.id,
  title: grade.title,
  isNew: false,
  initial: grade.groups,
  groups: { ok: true, groups: grade.groups },
});

/** 还不能试算或保存的原因，没有则为 null。 */
function blocker(drafts: readonly Draft[], tombstones: readonly string[]): string | null {
  for (const [index, draft] of drafts.entries()) {
    const name = `第 ${index + 1} 档`;
    if (draft.id.trim() === "") return `${name}还没有填 id`;
    if (draft.isNew && tombstones.includes(draft.id)) return `${name}的 id「${draft.id}」删除过，不能复用`;
    if (draft.title.trim() === "") return `${name}还没有填名称`;
    if (!draft.groups.ok) return `${name}：${draft.groups.reason}`;
  }
  return null;
}

const gradesOf = (drafts: readonly Draft[]): Grade[] =>
  drafts.map((draft) => ({
    id: draft.id.trim(),
    title: draft.title.trim(),
    groups: draft.groups.ok ? draft.groups.groups : [],
  }));

export function LadderEditor({
  gameId,
  productId,
  head,
  fields,
  onReload,
  onDone,
}: {
  readonly gameId: string;
  readonly productId: string;
  readonly head: LadderHead;
  readonly fields: readonly ConditionField[];
  /** 重读阶梯；抽屉随后在它上面重开编辑器。 */
  readonly onReload: () => void;
  readonly onDone: () => void;
}) {
  const { message } = App.useApp();
  const { ladder } = head;
  const [drafts, setDrafts] = useState<Draft[]>(() => ladder.grades.map(draftOf));
  const [errors, setErrors] = useState<LadderErrors | null>(null);
  const [problem, setProblem] = useState<{ title: string; stale: boolean } | null>(null);
  const [preview, setPreview] = useState<GradeLadderPreview | null>(null);
  const save = useSaveLadder(gameId, productId);
  const tryOut = usePreviewLadder(gameId, productId);
  const blocked = blocker(drafts, ladder.tombstones);
  const codeIds = new Set((ladder.code_default ?? []).map((grade) => grade.id));

  const change = (next: Draft[]) => {
    setDrafts(next);
    setPreview(null);
  };
  const update = (key: string, patch: Partial<Draft>) => {
    change(drafts.map((draft) => (draft.key === key ? { ...draft, ...patch } : draft)));
    setErrors(null);
  };
  const move = (index: number, by: -1 | 1) => {
    const next = [...drafts];
    const [moved] = next.splice(index, 1);
    if (moved !== undefined) next.splice(index + by, 0, moved);
    change(next);
    setErrors(null);
  };
  const refused = (error: unknown) => {
    if (isStaleLadder(error)) return setProblem({ title: errorTitle(error), stale: true });
    setErrors(error instanceof ApiError && error.errors.length > 0 ? ladderErrors(error.errors) : null);
    setProblem({ title: errorTitle(error), stale: false });
  };
  const titleOf = (id: string) =>
    RESERVED_GRADES[id]?.title ??
    drafts.find((draft) => draft.id === id)?.title ??
    ladder.grades.find((grade) => grade.id === id)?.title ??
    id;

  const run = (action: "preview" | "save") => {
    setProblem(null);
    setErrors(null);
    const grades = gradesOf(drafts);
    if (action === "preview") return tryOut.mutate(grades, { onSuccess: setPreview, onError: refused });
    save.mutate(grades, {
      onSuccess: () => {
        void message.success("已保存，全部件已按新阶梯重判");
        onDone();
      },
      onError: refused,
    });
  };

  return (
    <Flex vertical gap="small">
      {problem === null ? null : (
        <Alert
          type="error"
          showIcon
          title={problem.stale ? "阶梯已被修改（别处保存过，或代码默认变了）" : problem.title}
          description={
            problem.stale ? "重新加载后再编辑；这次的修改不会保留。" : errors?.ladder.join("；") || undefined
          }
          action={
            problem.stale ? (
              <Button size="small" onClick={onReload}>
                重新加载
              </Button>
            ) : undefined
          }
        />
      )}
      {ladder.tombstones.length === 0 ? null : (
        <Typography.Text type="secondary">删除过的档位 id 不能复用：{ladder.tombstones.join("、")}</Typography.Text>
      )}
      {drafts.map((draft, index) => {
        const own = errors?.grades.get(index);
        const tombstoned = draft.isNew && ladder.tombstones.includes(draft.id);
        const idError = tombstoned ? "这个 id 删除过，不能复用" : own?.id;
        return (
          <Card
            key={draft.key}
            size="small"
            aria-label={`第 ${index + 1} 档`}
            style={own === undefined ? {} : { borderColor: "var(--ant-color-error, #ff4d4f)" }}
            title={
              <Flex gap="small" align="flex-start" style={{ padding: "4px 0" }}>
                <Typography.Text type="secondary" style={{ lineHeight: "24px" }}>
                  {index + 1}
                </Typography.Text>
                <Flex vertical gap={2} style={{ width: 140 }}>
                  {draft.isNew ? (
                    <Input
                      size="small"
                      aria-label="档位 id"
                      placeholder="档位 id，如 epic"
                      value={draft.id}
                      status={idError === undefined ? "" : "error"}
                      onChange={(event) => update(draft.key, { id: event.target.value })}
                    />
                  ) : (
                    <Typography.Text code style={{ lineHeight: "24px" }}>
                      {draft.id}
                    </Typography.Text>
                  )}
                  {idError === undefined ? null : (
                    <Typography.Text type="danger" style={{ fontSize: 12, fontWeight: "normal" }}>
                      {idError}
                    </Typography.Text>
                  )}
                </Flex>
                <Flex vertical gap={2} style={{ flex: 1, minWidth: 0 }}>
                  <Input
                    size="small"
                    aria-label="档位名称"
                    placeholder="名称"
                    value={draft.title}
                    status={own?.title === undefined ? "" : "error"}
                    onChange={(event) => update(draft.key, { title: event.target.value })}
                  />
                  {own?.title === undefined ? null : (
                    <Typography.Text type="danger" style={{ fontSize: 12, fontWeight: "normal" }}>
                      {own.title}
                    </Typography.Text>
                  )}
                </Flex>
              </Flex>
            }
            extra={
              <Space size={0}>
                <Button
                  type="text"
                  size="small"
                  aria-label="上移"
                  icon={<ArrowUpOutlined />}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                />
                <Button
                  type="text"
                  size="small"
                  aria-label="下移"
                  icon={<ArrowDownOutlined />}
                  disabled={index === drafts.length - 1}
                  onClick={() => move(index, 1)}
                />
                <Tooltip
                  title={
                    draft.isNew || codeIds.has(draft.id) ? "删除这一档" : `删除这一档：保存后 id「${draft.id}」不能再用`
                  }
                >
                  <Button
                    type="text"
                    size="small"
                    danger
                    aria-label="删除这一档"
                    icon={<DeleteOutlined />}
                    onClick={() => change(drafts.filter((other) => other.key !== draft.key))}
                  />
                </Tooltip>
              </Space>
            }
          >
            <ConditionBuilder
              fields={fields}
              initial={draft.initial}
              invalid={own?.conditions.map((entry) => entry.at) ?? []}
              onChange={(groups) => update(draft.key, { groups })}
            />
            {own === undefined || own.conditions.length + own.other.length === 0 ? null : (
              <Flex vertical style={{ marginTop: 8 }}>
                {own.conditions.map(({ at, message: text }) => (
                  <Typography.Text key={`${at[0]}-${at[1]}`} type="danger">
                    第 {at[0] + 1} 组第 {at[1] + 1} 个条件：{text}
                  </Typography.Text>
                ))}
                {own.other.map((text) => (
                  <Typography.Text key={text} type="danger">
                    {text}
                  </Typography.Text>
                ))}
              </Flex>
            )}
          </Card>
        );
      })}
      <Button
        type="dashed"
        icon={<PlusOutlined />}
        onClick={() =>
          change([
            ...drafts,
            { key: crypto.randomUUID(), id: "", title: "", isNew: true, initial: [], groups: { ok: true, groups: [] } },
          ])
        }
      >
        添加档位
      </Button>
      {preview === null ? null : <PreviewResult preview={preview} titleOf={titleOf} />}
      <Flex gap="small" justify="flex-end" wrap>
        <Button onClick={onDone}>取消</Button>
        <Tooltip title={blocked}>
          <Button disabled={blocked !== null} loading={tryOut.isPending} onClick={() => run("preview")}>
            试算
          </Button>
        </Tooltip>
        <Popconfirm
          title="保存这条阶梯？"
          description="保存后立即按新阶梯重判这个产品的全部件（含回收站里的）。"
          okText="保存"
          cancelText="再看看"
          disabled={blocked !== null}
          onConfirm={() => run("save")}
        >
          <Tooltip title={blocked}>
            <Button type="primary" disabled={blocked !== null} loading={save.isPending}>
              保存
            </Button>
          </Tooltip>
        </Popconfirm>
      </Flex>
    </Flex>
  );
}

/** L5 的结果：各档现在与试算后的件数，以及会换档的件。 */
function PreviewResult({
  preview,
  titleOf,
}: {
  readonly preview: GradeLadderPreview;
  readonly titleOf: (id: string) => string;
}) {
  const rows = [...preview.grades, { id: "UNGRADED", ...preview.ungraded }];
  const delta = (before: number, after: number) =>
    after === before ? "—" : `${after > before ? "+" : "−"}${formatNumber(Math.abs(after - before))}`;
  return (
    <section aria-label="试算结果">
      <Typography.Title level={5}>试算结果</Typography.Title>
      <Table
        size="small"
        pagination={false}
        rowKey="id"
        dataSource={rows}
        columns={[
          { key: "grade", title: "档位", render: (_, row) => titleOf(row.id) },
          { key: "before", title: "现在", align: "right", render: (_, row) => `${formatNumber(row.before_count)} 件` },
          { key: "after", title: "试算后", align: "right", render: (_, row) => `${formatNumber(row.after_count)} 件` },
          { key: "delta", title: "变化", align: "right", render: (_, row) => delta(row.before_count, row.after_count) },
        ]}
      />
      {preview.changed_samples.length === 0 ? (
        <Typography.Text type="secondary">没有件会换档</Typography.Text>
      ) : (
        <Flex vertical gap={2} style={{ marginTop: 8 }}>
          <Typography.Text type="secondary">会换档的件（样本）</Typography.Text>
          {preview.changed_samples.map((sample) => (
            <Typography.Text key={sample.item.id}>
              {sample.item.purged ? "已清除的件" : sample.item.title}：{titleOf(sample.before)} →{" "}
              {titleOf(sample.after)}
            </Typography.Text>
          ))}
        </Flex>
      )}
    </section>
  );
}
