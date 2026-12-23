// 新建册 (ADR-0036 §2 册, ADR-0040 A2): a name and a slot template — products × counts, repeated N times. The album
// is created with its N slots in one request (`slots`), each named 「册位 i」 and wanting the template's products; the
// editor then renames or reshapes them. A refusal shows the problem's title and its field messages.
import { Alert, App, Button, Flex, Form, Input, InputNumber, Modal, Select, Typography } from "antd";
import { useState } from "react";
import { ApiError, errorTitle } from "../../api/client.ts";
import { type Album, type SlotRequirement, useCreateAlbum, useExporters } from "../../api/queries/albums.ts";
import type { Product } from "../../api/queries/games.ts";
import { validValues } from "../../lib/forms.ts";

/** The most slots an album has (ADR-0026 §2). */
export const MAX_SLOTS = 1000;

interface Values {
  readonly name: string;
  /** The delivery exporter's format: fixed once the album exists. */
  readonly exporter: string;
  readonly contract_digest?: string;
  readonly requirements: SlotRequirement[];
  readonly count: number;
}

export function CreateAlbumDialog({
  gameId,
  products,
  onCreated,
  onClose,
}: {
  readonly gameId: string;
  readonly products: readonly Product[];
  readonly onCreated: (album: Album) => void;
  readonly onClose: () => void;
}) {
  const { message } = App.useApp();
  const [form] = Form.useForm<Values>();
  const create = useCreateAlbum(gameId);
  const exporters = useExporters(gameId);
  const [problem, setProblem] = useState<{ title: string; lines: string[] } | null>(null);
  const live = products.filter((product) => product.pending === null);
  const format = Form.useWatch("exporter", form);
  const exporter = exporters.data?.items.find((e) => e.format === format);
  const contracts = exporter?.contracts ?? [];
  const chosen = Form.useWatch("contract_digest", form);
  const contract = contracts.find((c) => c.digest === chosen);
  const options = live
    .filter((p) => !exporter?.products || exporter.products.includes(p.id))
    .map((product) => ({ value: product.id, label: product.title }));

  const submit = async () => {
    const values = await validValues(form);
    if (values === undefined) return;
    setProblem(null);
    create.mutate(
      {
        name: values.name.trim(),
        exporter: values.exporter,
        ...(contract
          ? { contract_digest: contract.digest }
          : {
              slots: Array.from({ length: values.count }, (_, index) => ({
                name: `册位 ${index + 1}`,
                requirements: values.requirements.map((entry) => ({ ...entry })),
              })),
            }),
      },
      {
        onSuccess: (album) => {
          void message.success("已新建册");
          onCreated(album);
        },
        onError: (error) =>
          setProblem({
            title: errorTitle(error),
            lines: error instanceof ApiError ? error.errors.map((entry) => entry.message) : [],
          }),
      },
    );
  };

  return (
    <Modal
      open
      title="新建册"
      okText="新建"
      width={560}
      confirmLoading={create.isPending}
      onOk={() => void submit()}
      onCancel={onClose}
      destroyOnHidden
    >
      {problem === null ? null : (
        <Alert
          type="error"
          showIcon
          title={problem.title}
          description={problem.lines.length > 0 ? problem.lines.join("；") : undefined}
          style={{ marginBottom: 12 }}
        />
      )}
      <Form<Values>
        form={form}
        layout="vertical"
        initialValues={{ name: "", exporter: "zip", requirements: [{ product_id: live[0]?.id, count: 1 }], count: 10 }}
      >
        <Form.Item label="名称" name="name" rules={[{ required: true, whitespace: true, message: "请填写名称" }]}>
          <Input maxLength={80} />
        </Form.Item>
        <Form.Item label="导出格式" name="exporter" rules={[{ required: true, message: "请选择导出格式" }]}>
          <Select
            onChange={(value) => {
              const e = exporters.data?.items.find((row) => row.format === value);
              const first = live.find((p) => !e?.products || e.products.includes(p.id));
              form.setFieldsValue({
                contract_digest: e?.contracts?.[0]?.digest ?? "",
                requirements: first ? [{ product_id: first.id, count: 1 }] : [],
              });
            }}
            aria-label="导出格式"
            loading={exporters.isPending}
            options={(exporters.data?.items ?? []).map((e) => ({ value: e.format, label: e.title }))}
          />
        </Form.Item>
        {contracts.length > 0 && (
          <Form.Item label="素材合同" name="contract_digest" rules={[{ required: true, message: "请选择游戏合同" }]}>
            <Select
              aria-label="素材合同"
              options={contracts.map((c) => ({
                value: c.digest,
                label: c.id + " v" + c.version + " · " + c.slots.length + " 个必需槽",
              }))}
            />
          </Form.Item>
        )}
        {contract ? (
          <Flex vertical gap="small">
            <Typography.Text type="secondary">
              创建后在册内选择素材，也可以添加储备槽。游戏仅替换已登记的槽位。
            </Typography.Text>
            {contract.slots.map((s) => (
              <Flex key={s.name} justify="space-between">
                <Typography.Text code>{s.name}</Typography.Text>
                <span>{products.find((p) => p.id === s.product_id)?.title ?? s.product_id}</span>
              </Flex>
            ))}
          </Flex>
        ) : (
          <>
            <Typography.Text strong>每个册位要的产品</Typography.Text>
            <Form.List
              name="requirements"
              rules={[
                {
                  validator: async (_, value: readonly unknown[] | undefined) => {
                    if (!value || value.length === 0) throw new Error("至少要一种产品");
                  },
                },
              ]}
            >
              {(fields, { add, remove }, { errors }) => (
                <Flex vertical gap={4} style={{ margin: "8px 0 16px" }}>
                  {fields.map((field) => (
                    <Flex key={field.key} gap="small" role="group" aria-label={`第 ${field.name + 1} 种产品`}>
                      <Form.Item
                        name={[field.name, "product_id"]}
                        rules={[{ required: true, message: "请选择产品" }]}
                        style={{ flex: 1, marginBottom: 0 }}
                      >
                        <Select aria-label="产品" options={options} />
                      </Form.Item>
                      <Typography.Text style={{ paddingTop: 5 }}>×</Typography.Text>
                      <Form.Item name={[field.name, "count"]} rules={[{ required: true }]} style={{ marginBottom: 0 }}>
                        <InputNumber aria-label="数量" min={1} precision={0} suffix="格" />
                      </Form.Item>
                      <Button type="text" onClick={() => remove(field.name)}>
                        删除
                      </Button>
                    </Flex>
                  ))}
                  <div>
                    <Button size="small" type="dashed" onClick={() => add({ product_id: live[0]?.id, count: 1 })}>
                      添加产品
                    </Button>
                  </div>
                  <Form.ErrorList errors={errors} />
                </Flex>
              )}
            </Form.List>
            <Form.Item label="册位数" name="count" rules={[{ required: true, message: "请填写册位数" }]}>
              <InputNumber aria-label="册位数" min={1} max={MAX_SLOTS} precision={0} prefix="×" />
            </Form.Item>
          </>
        )}
      </Form>
    </Modal>
  );
}
