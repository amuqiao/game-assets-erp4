// 新建册先选用途，再按登记的交付方式配置。切换用途时显式清空另一类表单内容。
import { Alert, App, Button, Flex, Form, Input, InputNumber, Modal, Select, Typography } from "antd";
import { useState } from "react";
import { ApiError, errorTitle } from "../../api/client.ts";
import {
  type Album,
  type Exporter,
  type SlotRequirement,
  useCreateAlbum,
  useExporters,
} from "../../api/queries/albums.ts";
import type { Product } from "../../api/queries/games.ts";
import { ContractPosition } from "../../components/content/contract-position.tsx";
import { validValues } from "../../lib/forms.ts";

export const MAX_SLOTS = 1000;
type Kind = NonNullable<Exporter["album_kind"]>;
const KINDS: readonly { value: Kind; label: string }[] = [
  { value: "LEVELS", label: "关卡册" },
  { value: "ASSETS", label: "素材册" },
  { value: "GENERAL", label: "通用册" },
];
interface Stage {
  name: string;
  product_id: string;
  count: number;
}
interface Values {
  readonly name: string;
  readonly kind: Kind;
  readonly exporter: string | undefined;
  readonly contract_digest?: string | undefined;
  readonly requirements: SlotRequirement[];
  readonly stages: Stage[];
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
  const kind = Form.useWatch("kind", form);
  const format = Form.useWatch("exporter", { form, preserve: true });
  const chosen = Form.useWatch("contract_digest", { form, preserve: true });
  const available = exporters.data?.items ?? [];
  const supportedKinds = KINDS.filter((k) => available.some((e) => e.album_kind === k.value));
  const choices = available.filter((e) => e.album_kind === kind && e.album_kind !== null);
  const exporter = choices.find((e) => e.format === format);
  const contracts = exporter?.contracts ?? [];
  const contract = contracts.find((c) => c.digest === chosen);
  const live = products.filter((p) => p.pending === null && (!exporter?.products || exporter.products.includes(p.id)));
  const options = live.map((product) => ({ value: product.id, label: product.title }));
  const unavailable =
    contract?.slots.filter((s) => !products.some((p) => p.id === s.product_id && p.pending === null)) ?? [];

  const selectExporter = (entry: Exporter | undefined) => {
    const first = products.find((p) => p.pending === null && (!entry?.products || entry.products.includes(p.id)));
    setProblem(null);
    form.setFieldsValue({
      exporter: entry?.format,
      contract_digest: entry?.contracts?.length === 1 ? entry.contracts[0]?.digest : undefined,
      requirements: first ? [{ product_id: first.id, count: 1 }] : [],
      stages: [{ name: "阶段 1", product_id: first?.id ?? "", count: 1 }],
      count: 1,
    });
  };
  const submit = async () => {
    const values = await validValues(form);
    if (values === undefined || exporter === undefined || unavailable.length > 0) return;
    setProblem(null);
    create.mutate(
      {
        name: values.name.trim(),
        exporter: exporter.format,
        ...(kind === "ASSETS" && contract
          ? { contract_digest: contract.digest }
          : {
              slots:
                kind === "LEVELS"
                  ? values.stages.map((stage) => ({
                      name: stage.name.trim(),
                      requirements: [{ product_id: stage.product_id, count: stage.count }],
                    }))
                  : Array.from({ length: values.count }, (_, index) => ({
                      name: `册位 ${index + 1}`,
                      requirements: values.requirements.map((e) => ({ ...e })),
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
            lines: error instanceof ApiError ? error.errors.map((e) => e.message) : [],
          }),
      },
    );
  };
  return (
    <Modal
      open
      title="新建册"
      okText="新建"
      centered
      width={720}
      styles={{ body: { maxHeight: "65vh", overflowY: "auto", paddingRight: 8 } }}
      confirmLoading={create.isPending}
      okButtonProps={{
        disabled: exporters.isPending || exporters.isError || unavailable.length > 0 || supportedKinds.length === 0,
      }}
      onOk={() => void submit()}
      onCancel={onClose}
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
      {exporters.isSuccess && supportedKinds.length === 0 && (
        <Alert type="warning" showIcon title="游戏尚未登记可创建的册用途" />
      )}
      {problem && (
        <Alert
          type="error"
          showIcon
          title={problem.title}
          description={problem.lines.join("；") || undefined}
          style={{ marginBottom: 12 }}
        />
      )}
      <Form<Values> form={form} layout="vertical" initialValues={{ name: "" }}>
        <Form.Item label="名称" name="name" rules={[{ required: true, whitespace: true, message: "请填写名称" }]}>
          <Input maxLength={80} />
        </Form.Item>
        <Form.Item label="册用途" name="kind" rules={[{ required: true, message: "请选择册用途" }]}>
          <Select
            aria-label="册用途"
            loading={exporters.isPending}
            options={supportedKinds}
            onChange={(value: Kind) => {
              const matches = available.filter((e) => e.album_kind === value);
              selectExporter(matches.length === 1 ? matches[0] : undefined);
            }}
          />
        </Form.Item>
        {kind && (
          <>
            <Form.Item
              label="交付方式"
              name="exporter"
              hidden={choices.length === 1}
              rules={[{ required: true, message: "请选择交付方式" }]}
            >
              <Select
                aria-label="交付方式"
                options={choices.map((e) => ({ value: e.format, label: e.title }))}
                onChange={(value) => selectExporter(choices.find((e) => e.format === value))}
              />
            </Form.Item>
            {exporter && <Typography.Paragraph type="secondary">{exporter.description}</Typography.Paragraph>}
            {exporter && kind === "LEVELS" && (
              <>
                <Alert
                  type="info"
                  showIcon
                  title="各阶段按顺序编排，发布时一起生成交付包"
                  description={(exporter.release_formats ?? [])
                    .map((format) => available.find((e) => e.format === format)?.title ?? format)
                    .join("、")}
                />
                <Form.List
                  name="stages"
                  rules={[
                    {
                      validator: async (_, value: unknown[]) => {
                        if (!value?.length) throw Error("至少添加一个阶段");
                      },
                    },
                  ]}
                >
                  {(fields, { add, remove }, { errors }) => (
                    <Flex vertical gap="small" style={{ marginTop: 12 }}>
                      {fields.map((field) => (
                        <Flex
                          key={field.key}
                          gap="small"
                          align="start"
                          role="group"
                          aria-label={`阶段 ${field.name + 1}`}
                        >
                          <Form.Item
                            name={[field.name, "name"]}
                            rules={[{ required: true, whitespace: true, message: "请填写阶段名称" }]}
                            style={{ flex: 1 }}
                          >
                            <Input aria-label={`阶段 ${field.name + 1} 名称`} maxLength={80} />
                          </Form.Item>
                          <Form.Item
                            name={[field.name, "product_id"]}
                            rules={[{ required: true, message: "请选择产品" }]}
                            style={{ width: 160 }}
                          >
                            <Select aria-label={`阶段 ${field.name + 1} 产品`} options={options} />
                          </Form.Item>
                          <Form.Item
                            name={[field.name, "count"]}
                            rules={[{ required: true, message: "请填写关卡数量" }]}
                          >
                            <InputNumber
                              aria-label={`阶段 ${field.name + 1} 数量`}
                              min={1}
                              max={5000}
                              precision={0}
                              suffix="关"
                            />
                          </Form.Item>
                          <Button onClick={() => remove(field.name)}>移除阶段</Button>
                        </Flex>
                      ))}
                      <Button
                        type="dashed"
                        disabled={fields.length >= MAX_SLOTS || live.length === 0}
                        onClick={() => add({ name: `阶段 ${fields.length + 1}`, product_id: live[0]?.id, count: 1 })}
                      >
                        添加阶段
                      </Button>
                      <Form.ErrorList errors={errors} />
                    </Flex>
                  )}
                </Form.List>
              </>
            )}
            {exporter && kind === "ASSETS" && (
              <>
                <Form.Item
                  label="素材合同"
                  name="contract_digest"
                  rules={[{ required: true, message: "请选择游戏合同" }]}
                >
                  <Select
                    aria-label="素材合同"
                    options={contracts.map((c) => ({
                      value: c.digest,
                      label: `${c.id} v${c.version} · ${c.slots.filter((s) => !s.optional).length} 个必需位置 · ${c.slots.filter((s) => s.optional).length} 个可选位置`,
                    }))}
                  />
                </Form.Item>
                {contracts.length === 0 && <Alert type="warning" showIcon title="游戏尚未登记素材合同" />}
                {contract && (
                  <Flex vertical gap="middle">
                    <Typography.Text type="secondary">
                      合同创建所有位置。必需位置各选一件，可选位置留空将清除上次交付的内容。储备件随包交付，游戏只替换已登记的输出。
                    </Typography.Text>
                    {unavailable.length > 0 && (
                      <Alert
                        type="warning"
                        showIcon
                        title="合同中的产品已停用或未登记"
                        description={unavailable.map((s) => s.product_id).join("、")}
                      />
                    )}
                    {contract.slots.map((position) => (
                      <ContractPosition
                        contract={contract}
                        key={position.name}
                        position={position}
                        products={products}
                      />
                    ))}
                  </Flex>
                )}
              </>
            )}
            {exporter && kind === "GENERAL" && (
              <>
                <Typography.Paragraph type="secondary">用于整理原件，按产品和数量配置各册位。</Typography.Paragraph>
                <Typography.Text strong>每个册位要的产品</Typography.Text>
                <Form.List
                  name="requirements"
                  rules={[
                    {
                      validator: async (_, value: unknown[]) => {
                        if (!value?.length) throw Error("至少要一种产品");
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
                          <Form.Item
                            name={[field.name, "count"]}
                            rules={[{ required: true }]}
                            style={{ marginBottom: 0 }}
                          >
                            <InputNumber aria-label="数量" min={1} precision={0} suffix="格" />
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
                          disabled={live.length === 0}
                          onClick={() => add({ product_id: live[0]?.id, count: 1 })}
                        >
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
          </>
        )}
      </Form>
    </Modal>
  );
}
