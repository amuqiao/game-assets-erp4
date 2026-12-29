// 导入（ADR-0042 §12，I11）：只对声明了 `importable` 的产品显示。选一个文件、填产品的 GIVEN 属性（MEASURED 属性由服务端
// 量出，这里不收）提交；导入键在打开对话框时生成一次，只保证网络重试幂等（同一个文件可以换名字、换产品再导入）。
// 产品声明了上限就在选文件时先提示，文件类型与内容以服务端的校验为准。成功后打开新件的详情；重试拿回的件已在回收站时
// 单独提示，不算导入成功。
import { InboxOutlined, UploadOutlined } from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { Alert, App, Form, Input, InputNumber, Modal, Radio, Select, Typography, Upload } from "antd";
import { useState } from "react";
import type { useImportItem } from "../../api/queries/items.ts";
import { formatBytes } from "../../lib/format.ts";

type Product = components["schemas"]["Product"];
type Attribute = components["schemas"]["AttributeDeclaration"];
type Value = components["schemas"]["AttributeValue"];

/** A string attribute that may be longer than this gets a multi-line input. */
const LONG_TEXT = 200;

// 浏览器可能不识别 GLB，也可能不给 JSON 类型。后缀只补产品已声明的类型，具体内容仍由服务端校验。
const FILE_EXTENSIONS: Readonly<Record<string, string>> = {
  "model/gltf-binary": ".glb",
  "application/json": ".json",
  "audio/wav": ".wav",
  "audio/mpeg": ".mp3",
  "audio/ogg": ".ogg",
};

export function importFormats(mediaTypes: readonly string[]) {
  return mediaTypes.map((type) => (type === "image/png" ? ".png" : (FILE_EXTENSIONS[type] ?? type))).join("、");
}

export function fileForImport(file: File, mediaTypes: readonly string[]): File {
  if (file.type === "audio/x-wav" && mediaTypes.includes("audio/wav"))
    return new File([file], file.name, { type: "audio/wav" });
  if (file.type !== "" && file.type !== "application/octet-stream") return file;
  const mediaType = mediaTypes.find((type) => {
    const extension = FILE_EXTENSIONS[type];
    return extension !== undefined && file.name.toLowerCase().endsWith(extension);
  });
  return mediaType === undefined
    ? file
    : new File([file], file.name, { type: mediaType, lastModified: file.lastModified });
}

/** The input for one GIVEN attribute, by its type (the direct child of its `Form.Item`, which binds it). */
function attributeInput(attribute: Attribute) {
  const options = (attribute.enum_values ?? []).map((v) => ({ value: v.value, label: v.title }));
  switch (attribute.type) {
    case "STRING":
      // 长文本（如音频的描述，上限几百字）给多行框，短名与键仍是单行。
      return (attribute.constraints.max_length ?? 0) > LONG_TEXT ? (
        <Input.TextArea maxLength={attribute.constraints.max_length} autoSize={{ minRows: 2, maxRows: 6 }} />
      ) : (
        <Input maxLength={attribute.constraints.max_length} />
      );
    case "INTEGER":
    case "DECIMAL":
      return (
        <InputNumber
          {...(attribute.constraints.min === undefined ? {} : { min: attribute.constraints.min })}
          {...(attribute.constraints.max === undefined ? {} : { max: attribute.constraints.max })}
          {...(attribute.type === "INTEGER" ? { precision: 0 } : {})}
          {...(attribute.unit === null ? {} : { suffix: attribute.unit })}
          style={{ width: "100%" }}
        />
      );
    case "BOOLEAN":
      // 未声明、明确为否、明确为是分别影响册位匹配。
      return (
        <Radio.Group aria-label={attribute.title}>
          {!attribute.required && <Radio value="">未指定</Radio>}
          <Radio value={false}>否</Radio>
          <Radio value={true}>是</Radio>
        </Radio.Group>
      );
    case "ENUM":
      return <Select options={options} />;
    case "LIST":
      return attribute.item_type === "ENUM" ? <Select mode="multiple" options={options} /> : <Select mode="tags" />;
  }
}

/** Form values as attribute values: empty optional ones left out, numeric list entries as numbers. */
function attributesOf(product: Product, values: Record<string, unknown>): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const attribute of product.attributes) {
    const value = values[attribute.name];
    if (attribute.source !== "GIVEN" || value === undefined || value === null || value === "") continue;
    const numeric = attribute.item_type === "INTEGER" || attribute.item_type === "DECIMAL";
    out[attribute.name] = attribute.type === "LIST" && numeric ? (value as string[]).map(Number) : (value as Value);
  }
  return out;
}

export function ImportDialog({
  importItem,
  errorTitle,
  product,
  onClose,
  onImported,
  initialAttributes,
  fixedAttributes,
  requiredAttributes,
}: {
  readonly importItem: ReturnType<typeof useImportItem>;
  readonly errorTitle: (cause: unknown) => string;
  readonly product: Product;
  readonly fixedAttributes?: Record<string, Value>;
  readonly requiredAttributes?: readonly string[];
  readonly initialAttributes?: Record<string, Value>;
  readonly onClose: () => void;
  readonly onImported: (itemId: string, title: string) => void;
}) {
  const { message } = App.useApp();
  const [form] = Form.useForm<Record<string, unknown>>();
  const [file, setFile] = useState<File | null>(null);
  const [importKey] = useState(() => crypto.randomUUID());
  const [binned, setBinned] = useState(false);
  const given = product.attributes.filter((a) => a.source === "GIVEN");
  const limit = product.media.max_bytes;
  const tooLarge = file !== null && limit !== null && file.size > limit;

  const submit = async () => {
    const values = await form.validateFields();
    if (file === null) return;
    const { item, created } = await importItem.mutateAsync({
      productId: product.id,
      attributes: attributesOf(product, { ...values, ...fixedAttributes }),
      file,
      importKey,
    });
    if (!created && item.deleted_at !== null) {
      setBinned(true);
      return;
    }
    message.success(`已导入「${item.title}」`);
    onImported(item.id, item.title);
  };

  return (
    <Modal
      open
      title={`导入${product.title}`}
      okText="导入"
      okButtonProps={{ icon: <UploadOutlined />, disabled: file === null || tooLarge, loading: importItem.isPending }}
      onOk={() => void submit().catch(() => undefined)}
      onCancel={onClose}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" {...(initialAttributes ? { initialValues: initialAttributes } : {})}>
        <Form.Item label="文件" required>
          <Upload.Dragger
            accept={product.media.content
              .flatMap((type) => [type, ...(FILE_EXTENSIONS[type] ? [FILE_EXTENSIONS[type]] : [])])
              .join(",")}
            maxCount={1}
            beforeUpload={(picked) => {
              setFile(fileForImport(picked, product.media.content));
              setBinned(false);
              importItem.reset();
              return false;
            }}
            onRemove={() => setFile(null)}
            fileList={file === null ? [] : [{ uid: "picked", name: file.name, size: file.size, status: "done" }]}
          >
            <p className="ant-upload-drag-icon">
              <InboxOutlined />
            </p>
            <Typography.Text>点击或拖入文件</Typography.Text>
            <br />
            <Typography.Text type="secondary">
              {importFormats(product.media.content)}
              {limit === null ? "" : `，不超过 ${formatBytes(limit)}`}
            </Typography.Text>
          </Upload.Dragger>
        </Form.Item>
        {tooLarge ? (
          <Alert
            type="error"
            showIcon
            title={`文件 ${formatBytes(file.size)}，超过这个产品的上限 ${formatBytes(limit)}`}
            style={{ marginBottom: 16 }}
          />
        ) : null}
        {given
          .filter((a) => !Object.hasOwn(fixedAttributes ?? {}, a.name))
          .map((attribute) => (
            <Form.Item
              key={attribute.name}
              name={attribute.name}
              label={attribute.title}
              tooltip={attribute.description ?? undefined}
              initialValue={attribute.type === "BOOLEAN" && !attribute.required ? "" : undefined}
              rules={
                attribute.required || requiredAttributes?.includes(attribute.name)
                  ? [{ required: true, message: `请填写${attribute.title}` }]
                  : []
              }
            >
              {attributeInput(attribute)}
            </Form.Item>
          ))}
      </Form>
      {importItem.isError ? <Alert type="error" showIcon title={errorTitle(importItem.error)} /> : null}
      {binned ? (
        <Alert
          type="warning"
          showIcon
          title="该文件对应的件在回收站"
          description="到回收站恢复它，或重新打开导入另起一件"
        />
      ) : null}
    </Modal>
  );
}
