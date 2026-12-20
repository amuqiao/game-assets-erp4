// 单个模型与批量渲染使用同一张显式参数表，切换预设只预填。
import { Alert, App, Button, Flex, Form, Input, InputNumber, Popconfirm, Select, Switch } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { type RenderRecipe, useRenderPresets, useSaveRenderPresets } from "../../api/queries/model-renders.ts";

export const INITIAL_RECIPE: RenderRecipe = {
  version: 1,
  purpose: "PREVIEW",
  projection: "ORTHOGRAPHIC",
  yaw_deg: -45,
  pitch_deg: 20,
  light: "STUDIO",
  pixel_width: 512,
  pixel_height: 512,
  transparent: true,
};
export interface RecipeValues {
  name: string;
  recipe: RenderRecipe;
}
export function ModelRecipeForm({
  gameId,
  busy,
  onSubmit,
  initialValues,
}: {
  readonly gameId: string;
  readonly busy: boolean;
  readonly onSubmit: (values: RecipeValues) => void;
  readonly initialValues?: RecipeValues;
}) {
  const [form] = Form.useForm<RecipeValues>();
  const { message } = App.useApp();
  const presets = useRenderPresets(gameId),
    save = useSaveRenderPresets(gameId);
  const [chosen, setChosen] = useState<string>();
  const purpose = Form.useWatch(["recipe", "purpose"], form);
  const max = purpose === "RENDER" ? 2048 : 4096;
  const manage = async (remove: boolean) => {
    if (!presets.data) return;
    try {
      const values = remove ? undefined : await form.validateFields();
      const name = values?.name.trim();
      const list = presets.data.data.presets.filter((p) => p.name !== (remove ? chosen : name));
      if (values && name) list.push({ name, recipe: values.recipe });
      await save.mutateAsync({ etag: presets.data.etag, data: { presets: list } });
      setChosen(remove ? undefined : name);
      void message.success(remove ? "已移除预设" : "已保存预设");
    } catch (error) {
      if (error instanceof Error) void message.error(errorTitle(error));
    }
  };
  return (
    <Form
      form={form}
      disabled={busy}
      layout="vertical"
      initialValues={initialValues ?? { name: "斜侧面", recipe: INITIAL_RECIPE }}
      onFinish={onSubmit}
    >
      <Form.Item label="共享渲染预设">
        <Flex gap="small" wrap>
          <Select
            aria-label="共享渲染预设"
            style={{ minWidth: 180, flex: 1 }}
            allowClear
            value={chosen}
            loading={presets.isLoading}
            options={presets.data?.data.presets.map((p) => ({ value: p.name, label: p.name })) ?? []}
            onChange={(name) => {
              setChosen(name);
              const p = presets.data?.data.presets.find((p) => p.name === name);
              if (p) form.setFieldsValue({ name: p.name, recipe: p.recipe });
            }}
          />
          <Button disabled={!presets.data} loading={save.isPending} onClick={() => void manage(false)}>
            保存为预设
          </Button>
          {chosen ? (
            <Popconfirm
              title="移除这个共享预设？"
              description="已经生成的渲染图保留原有参数。"
              onConfirm={() => manage(true)}
            >
              <Button danger loading={save.isPending}>
                移除预设
              </Button>
            </Popconfirm>
          ) : null}
        </Flex>
      </Form.Item>
      {presets.isError ? (
        <Form.Item>
          <span role="alert">{errorTitle(presets.error)}</span>
          <Button onClick={() => void presets.refetch()}>重新读取预设</Button>
        </Form.Item>
      ) : null}
      {save.isError ? (
        <Alert
          type="error"
          showIcon
          title={errorTitle(save.error)}
          action={<Button onClick={() => void presets.refetch()}>重新读取预设</Button>}
        />
      ) : null}
      <Form.Item name="name" label="渲染名称" rules={[{ required: true, whitespace: true, max: 120 }]}>
        <Input maxLength={120} />
      </Form.Item>
      <Form.Item name={["recipe", "version"]} hidden>
        <InputNumber />
      </Form.Item>
      <Flex gap="middle" wrap>
        <Form.Item name={["recipe", "purpose"]} label="用途" rules={[{ required: true }]}>
          <Select
            style={{ width: 130 }}
            options={[
              { value: "PREVIEW", label: "预览" },
              { value: "RENDER", label: "正式出图" },
            ]}
          />
        </Form.Item>
        <Form.Item name={["recipe", "projection"]} label="投影方式" rules={[{ required: true }]}>
          <Select
            style={{ width: 130 }}
            options={[
              { value: "ORTHOGRAPHIC", label: "正交" },
              { value: "PERSPECTIVE", label: "透视" },
            ]}
          />
        </Form.Item>
        <Form.Item name={["recipe", "light"]} label="灯光" rules={[{ required: true }]}>
          <Select
            style={{ width: 130 }}
            options={[
              { value: "STUDIO", label: "摄影棚" },
              { value: "DAYLIGHT", label: "日光" },
            ]}
          />
        </Form.Item>
      </Flex>
      <Flex gap="middle" wrap>
        {(
          [
            ["yaw_deg", "水平角度", -180, 180],
            ["pitch_deg", "俯仰角度", -90, 90],
            ["pixel_width", "宽度", 1, max],
            ["pixel_height", "高度", 1, max],
          ] as const
        ).map(([key, label, min, maxValue]) => (
          <Form.Item
            key={key}
            name={["recipe", key]}
            label={label}
            rules={[{ required: true }, { type: "number", min, max: maxValue }]}
          >
            <InputNumber
              min={min}
              max={maxValue}
              {...(key === "pixel_width" || key === "pixel_height" ? { precision: 0 } : {})}
            />
          </Form.Item>
        ))}
      </Flex>
      <Form.Item name={["recipe", "transparent"]} label="透明背景" valuePropName="checked">
        <Switch />
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={busy}>
        开始渲染
      </Button>
    </Form>
  );
}
