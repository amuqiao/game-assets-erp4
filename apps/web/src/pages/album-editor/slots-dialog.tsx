// 设置册位 (ADR-0026 §2 改结构, ADR-0040 A6): the number of slots N, then each slot's name and requirements (product ×
// count). Raising N appends slots that copy the last slot's requirements; lowering it drops slots from the end. Saving
// is two steps: the check (`:set-slots?validate_only=true`) lists the items the change would take out — which cells go
// is the API's rule, the page does not work it out — and only the confirmation writes, with `If-Match`. A `412` (the
// album changed meanwhile) rereads it and returns to editing; the edits stay.

import type { RJSFSchema } from "@rjsf/utils";
import { Alert, App, Button, Flex, Form, Input, InputNumber, Modal, Select, Typography, theme } from "antd";
import { useState } from "react";
import { ApiError, errorTitle } from "../../api/client.ts";
import {
  type Album,
  checkAlbumSlots,
  isStale,
  type RemovedCell,
  type SlotInput,
  useExporters,
  useSetAlbumSlots,
} from "../../api/queries/albums.ts";
import type { Product } from "../../api/queries/games.ts";
import { EvidenceRefWidget, GradeRefWidget, ItemRefWidget } from "../../app/param-ref-widgets.tsx";
import { ContractPosition } from "../../components/content/contract-position.tsx";
import { ParamsForm } from "../../components/params-form/params-form.tsx";
import { STALE_MESSAGE } from "./feedback.ts";
import { conditionLine, SlotSpec } from "./spec-panel.tsx";

export const MAX_SLOTS = 1000;

interface FormValues {
  readonly count: number;
  readonly slots: SlotInput[];
}

export interface SlotsDialogProps {
  readonly gameId: string;
  readonly album: Album;
  readonly products: readonly Product[];
  readonly onClose: () => void;
}

/** 「#3 册位：message」 for a problem's field pointer (`/slots/2/requirements/0/count`). */
function locateError(pointer: string, message: string): string {
  const match = /^\/slots\/(\d+)/.exec(pointer);
  return match ? `#${Number(match[1]) + 1} 册位：${message}` : message;
}

export function SlotsDialog({ gameId, album, products, onClose }: SlotsDialogProps) {
  const { token } = theme.useToken();
  const { message } = App.useApp();
  const [form] = Form.useForm<FormValues>();
  const exporters = useExporters(gameId);
  const exporter = exporters.data?.items.find((e) => e.format === album.exporter);
  const levels = exporter?.album_kind === "LEVELS";
  const contract = exporter?.contracts?.find((c) => c.digest === album.manifest?.contract_digest);
  const eligible = products.filter((p) => !exporter?.products || exporter.products.includes(p.id));
  const productMap = new Map(products.map((p) => [p.id, p]));
  const required = new Set(contract?.slots.map((s) => s.name));
  const editableSpec = (slot: SlotInput | undefined) =>
    album.manifest === null && slot?.requirements.length === 1
      ? productMap.get(slot.requirements[0]?.product_id ?? "")?.slot_spec
      : null;
  const save = useSetAlbumSlots(gameId, album.id);
  const [checking, setChecking] = useState(false);
  const [removed, setRemoved] = useState<readonly RemovedCell[] | null>(null);
  const [editingSpec, setEditingSpec] = useState<{
    index: number;
    schema: RJSFSchema;
    value: Record<string, unknown>;
  } | null>(null);
  const [problem, setProblem] = useState<{ title: string; lines: string[] } | null>(null);
  const slotName = new Map(album.slots.map((slot, index) => [slot.id, `#${index + 1} ${slot.name}`]));

  const fail = (error: unknown) => {
    setRemoved(null);
    if (isStale(error)) {
      void message.warning(STALE_MESSAGE);
      return;
    }
    const errors = error instanceof ApiError ? error.errors : [];
    setProblem({ title: errorTitle(error), lines: errors.map((entry) => locateError(entry.pointer, entry.message)) });
  };

  const slotsOf = (values: FormValues): SlotInput[] =>
    values.slots.map((slot) => ({
      ...(slot.id === undefined ? {} : { id: slot.id }),
      name: slot.name,
      requirements: slot.requirements,
      ...(slot.spec === undefined || !editableSpec(slot) ? {} : { spec: slot.spec }),
    }));

  const check = async () => {
    await form.validateFields();
    // All values, not only the fields' own: a kept slot's `id` has no field.
    const values = form.getFieldsValue(true) as FormValues;
    setProblem(null);
    setChecking(true);
    try {
      setRemoved(await checkAlbumSlots(gameId, album.id, slotsOf(values)));
    } catch (error) {
      fail(error);
    } finally {
      setChecking(false);
    }
  };

  const confirm = () =>
    save.mutate(slotsOf(form.getFieldsValue(true) as FormValues), {
      onSuccess: () => {
        void message.success("已保存册位");
        onClose();
      },
      onError: fail,
    });

  const resize = (count: number | null) => {
    if (count === null) return;
    const slots: SlotInput[] = form.getFieldValue("slots") ?? [];
    const last = slots.at(-1);
    const next = slots.slice(0, count);
    for (let index = next.length; index < count; index++)
      next.push({ name: `册位 ${index + 1}`, requirements: (last?.requirements ?? []).map((entry) => ({ ...entry })) });
    form.setFieldValue("slots", next);
  };

  const footer =
    removed === null
      ? [
          <Button key="cancel" onClick={onClose}>
            取消
          </Button>,
          <Button
            key="check"
            type="primary"
            loading={checking}
            disabled={!exporter || exporters.isError}
            onClick={() => void check()}
          >
            检查
          </Button>,
        ]
      : [
          <Button key="back" onClick={() => setRemoved(null)}>
            返回修改
          </Button>,
          <Button key="confirm" type="primary" danger={removed.length > 0} loading={save.isPending} onClick={confirm}>
            确认保存
          </Button>,
        ];

  return (
    <Modal
      open
      title="设置册位"
      centered
      width={720}
      styles={{ body: { maxHeight: "65vh", overflowY: "auto", paddingRight: 8 } }}
      onCancel={onClose}
      footer={footer}
      destroyOnHidden
    >
      {exporters.isError && (
        <Alert
          type="error"
          showIcon
          title={errorTitle(exporters.error)}
          action={<Button onClick={() => void exporters.refetch()}>重新加载</Button>}
        />
      )}
      {problem === null ? null : (
        <Alert
          type="error"
          showIcon
          title={problem.title}
          description={problem.lines.length > 0 ? problem.lines.join("；") : undefined}
          style={{ marginBottom: token.marginSM }}
        />
      )}
      {removed === null ? null : (
        <Flex vertical gap="small" role="region" aria-label="检查结果">
          {removed.length === 0 ? (
            <Alert type="success" showIcon title="不会移出任何件" />
          ) : (
            <>
              <Alert type="warning" showIcon title={`保存后将移出 ${removed.length} 件`} />
              <ul aria-label="将移出的件" style={{ margin: 0, paddingInlineStart: token.paddingMD }}>
                {removed.map((entry) => (
                  <li key={entry.cell_id}>
                    {entry.item.purged ? "已清除的件" : entry.item.title}
                    <Typography.Text type="secondary">
                      （{slotName.get(entry.slot_id) ?? entry.slot_id}）
                    </Typography.Text>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Flex>
      )}
      <Form<FormValues>
        form={form}
        layout="vertical"
        hidden={removed !== null}
        initialValues={{
          count: album.slots.length,
          slots: album.slots.map((slot) => ({
            id: slot.id,
            name: slot.name,
            requirements: slot.requirements,
            ...(album.manifest === null && slot.spec !== null ? { spec: slot.spec } : {}),
          })),
        }}
      >
        {contract ? (
          <Typography.Paragraph type="secondary">
            {contract.id} v{contract.version} ·
            合同位置及规格由游戏登记，可选位置允许留空。储备位置独立配置，只能选直出产品。储备件随包交付，游戏不安装。
          </Typography.Paragraph>
        ) : levels ? (
          <Typography.Paragraph type="secondary">
            各阶段按顺序编排，可配置关卡数量及尺寸、步数、机制、难度等硬条件。仅填空位会保护已选关卡。保存后不合条件的已选关卡会提示，发布前须处理。
          </Typography.Paragraph>
        ) : (
          <Form.Item label="册位数" name="count" rules={[{ required: true }]}>
            <InputNumber min={1} max={MAX_SLOTS} precision={0} onChange={resize} />
          </Form.Item>
        )}
        <Form.List name="slots">
          {(fields, { add, remove }) => (
            <Flex vertical gap="small">
              {fields.map((field) => (
                <Flex
                  key={field.key}
                  gap="small"
                  wrap
                  align="start"
                  role="group"
                  aria-label={`第 ${field.name + 1} 个册位`}
                >
                  <Typography.Text type="secondary" style={{ width: 40, paddingTop: 5 }}>
                    #{field.name + 1}
                  </Typography.Text>
                  {contract && required.has(form.getFieldValue(["slots", field.name, "name"])) ? (
                    <Flex flex={1}>
                      {contract.slots
                        .filter((position) => position.name === form.getFieldValue(["slots", field.name, "name"]))
                        .map((position) => (
                          <ContractPosition
                            contract={contract}
                            key={position.name}
                            position={position}
                            products={products}
                          />
                        ))}
                    </Flex>
                  ) : (
                    <>
                      <Form.Item
                        name={[field.name, "name"]}
                        rules={[{ required: true, whitespace: true, message: "请填写名称" }]}
                        style={{ width: 180, marginBottom: 0 }}
                      >
                        <Input aria-label={`#${field.name + 1} 名称`} maxLength={80} />
                      </Form.Item>
                      {contract ? (
                        <>
                          <Form.Item
                            name={[field.name, "requirements", 0, "product_id"]}
                            rules={[{ required: true, message: "请选择产品" }]}
                            style={{ flex: 1, marginBottom: 0 }}
                          >
                            <Select
                              aria-label="储备产品"
                              options={eligible
                                .filter((p) => p.pending === null)
                                .map((p) => ({ value: p.id, label: p.title }))}
                            />
                          </Form.Item>
                          <Button onClick={() => remove(field.name)}>移除</Button>
                        </>
                      ) : (
                        <>
                          <Requirements slotField={field.name} products={eligible} levels={levels} />
                          {levels && <Button onClick={() => remove(field.name)}>移除阶段</Button>}
                        </>
                      )}
                    </>
                  )}
                  {album.manifest === null && (
                    <Form.Item noStyle shouldUpdate>
                      {() => {
                        const slot = form.getFieldValue(["slots", field.name]) as SlotInput | undefined;
                        const definition = editableSpec(slot);
                        if (!definition) return null;
                        return (
                          <Flex gap="small" align="center" style={{ flexBasis: "100%", paddingLeft: 48 }}>
                            <Button
                              onClick={() =>
                                setEditingSpec({
                                  index: field.name,
                                  schema: definition.schema as RJSFSchema,
                                  value: slot?.spec ?? {},
                                })
                              }
                            >
                              {slot?.spec && Object.keys(slot.spec).length ? "编辑选件条件" : "设置选件条件"}
                            </Button>
                            {slot?.spec && Object.keys(slot.spec).length > 0 && (
                              <>
                                <Typography.Text type="secondary">
                                  已设置 {Object.keys(slot.spec).length} 项条件
                                </Typography.Text>
                                <Button onClick={() => form.setFieldValue(["slots", field.name, "spec"], null)}>
                                  清除条件
                                </Button>
                              </>
                            )}
                          </Flex>
                        );
                      }}
                    </Form.Item>
                  )}
                  {album.slots
                    .filter(
                      (slot) =>
                        !editableSpec(slot) &&
                        slot.id === form.getFieldValue(["slots", field.name, "id"]) &&
                        (slot.spec !== null || slot.conditions.length > 0),
                    )
                    .map((slot) => (
                      <details key={slot.id} style={{ flexBasis: "100%" }}>
                        <summary>已登记规格（只读）</summary>
                        <SlotSpec
                          slot={slot}
                          conditionsOf={conditionLine(productMap, slot.requirements[0]?.product_id ?? "")}
                        />
                      </details>
                    ))}
                </Flex>
              ))}
              {levels && (
                <Button
                  type="dashed"
                  disabled={fields.length >= MAX_SLOTS || !eligible.some((p) => p.pending === null)}
                  onClick={() =>
                    add({
                      name: `阶段 ${fields.length + 1}`,
                      requirements: [{ product_id: eligible.find((p) => p.pending === null)?.id, count: 1 }],
                    })
                  }
                >
                  添加阶段
                </Button>
              )}
              {contract && (
                <Button
                  type="dashed"
                  disabled={fields.length >= MAX_SLOTS || !eligible.some((p) => p.pending === null)}
                  onClick={() =>
                    add({
                      name: "",
                      requirements: [{ product_id: eligible.find((p) => p.pending === null)?.id, count: 1 }],
                    })
                  }
                >
                  添加储备槽
                </Button>
              )}
            </Flex>
          )}
        </Form.List>
      </Form>
      {editingSpec && (
        <Modal
          open
          title={`第 ${editingSpec.index + 1} 个册位的选件条件`}
          centered
          width={640}
          styles={{ body: { maxHeight: "72vh", overflowY: "auto", paddingRight: 10 } }}
          footer={null}
          onCancel={() => setEditingSpec(null)}
          destroyOnHidden
        >
          <Typography.Paragraph>
            只填写本阶段必须满足的条件，留空不限制。保存册位后，手动选件、自动分配与发布会使用相同要求。
          </Typography.Paragraph>
          <ParamsForm
            schema={editingSpec.schema}
            formData={editingSpec.value}
            onChange={(value) => setEditingSpec({ ...editingSpec, value })}
            onSubmit={(value) => {
              form.setFieldValue(["slots", editingSpec.index, "spec"], value);
              setEditingSpec(null);
            }}
            serverErrors={[]}
            refWidgets={{ ITEM: ItemRefWidget, GRADE: GradeRefWidget, IMAGE_EVIDENCE: EvidenceRefWidget }}
            enumTitles={{}}
            paramTitles={{}}
            disabled={false}
          >
            <div
              style={{ position: "sticky", bottom: 0, paddingBlock: 12, background: token.colorBgElevated, zIndex: 2 }}
            >
              <Button htmlType="submit" type="primary">
                保存条件
              </Button>
            </div>
          </ParamsForm>
        </Modal>
      )}
    </Modal>
  );
}

/** One slot's requirements: product × count rows. */
function Requirements({
  slotField,
  products,
  levels,
}: {
  readonly slotField: number;
  readonly products: readonly Product[];
  readonly levels: boolean;
}) {
  const options = products.map((product) => ({
    value: product.id,
    label: product.pending === null ? product.title : `${product.title}（待确认）`,
    disabled: product.pending !== null,
  }));
  return (
    <Form.List name={[slotField, "requirements"]}>
      {(fields, { add, remove }) => (
        <Flex vertical gap={4} style={{ flex: 1 }}>
          {fields.map((field) => (
            <Flex key={field.key} gap="small">
              <Form.Item
                name={[field.name, "product_id"]}
                rules={[{ required: true, message: "请选择产品" }]}
                style={{ flex: 1, marginBottom: 0 }}
              >
                <Select aria-label={`#${slotField + 1} 产品`} options={options} />
              </Form.Item>
              <Form.Item name={[field.name, "count"]} rules={[{ required: true }]} style={{ marginBottom: 0 }}>
                <InputNumber
                  aria-label={`#${slotField + 1} 数量`}
                  min={1}
                  precision={0}
                  suffix={levels ? "关" : "格"}
                />
              </Form.Item>
              <Button type="text" onClick={() => remove(field.name)}>
                删除
              </Button>
            </Flex>
          ))}
          <div>
            <Button
              size="small"
              type="dashed"
              disabled={!products.some((p) => p.pending === null)}
              onClick={() => add({ product_id: products.find((p) => p.pending === null)?.id, count: 1 })}
            >
              添加产品
            </Button>
          </div>
        </Flex>
      )}
    </Form.List>
  );
}
