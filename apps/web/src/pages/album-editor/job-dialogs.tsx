// The two object actions of the editor that start a Job (ADR-0014 §3: object-action Jobs are submitted only through
// the album's endpoints). 自动分配 (A14): the mode and the allocator — the allocators that serve the album's products
// (G6, filtered locally by `product_ids`, `[]` meaning every product) and 「默认」, which sends no allocator and names
// the one ADR-0026 §3 says the API will pick — plus 「找回最近的方案」 (J1). 导出 (A17): the format (G7, the platform's
// generic ZIP first). Each dialog keeps one idempotency key while open, so a double submit returns the same Job.
import { Alert, App, Button, Flex, Form, InputNumber, Modal, Radio, Select, Skeleton, Switch } from "antd";
import { useRef, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import {
  type Album,
  type AlbumImageExport,
  type AllocationMode,
  type Allocator,
  fetchLatestPlan,
  type Slot,
  useAllocateAlbum,
  useAllocators,
  useExportAlbum,
  useExporters,
} from "../../api/queries/albums.ts";
import type { Product } from "../../api/queries/games.ts";
import { ALLOCATION_MODE } from "../../dicts/index.ts";
import { validValues } from "../../lib/forms.ts";
import { useWriteFailure } from "./feedback.ts";

/** The products the album's slots want, frozen ones left out (their cells are never allocated, ADR-0043 §4). */
const albumProducts = (album: Album, products: readonly Product[]): string[] => {
  const live = new Set(products.filter((product) => product.pending === null).map((product) => product.id));
  return [...new Set(album.slots.flatMap((slot) => slot.requirements.map((entry) => entry.product_id)))].filter((id) =>
    live.has(id),
  );
};

const serves = (allocator: Allocator, productId: string) =>
  allocator.product_ids.length === 0 || allocator.product_ids.includes(productId);

/**
 * The allocator the API uses when none is sent (ADR-0026 §3): the products' default allocator when they all share one,
 * else the platform's. Shown only to name 「默认」; the request leaves the choice to the API.
 */
export function defaultAllocator(
  allocators: readonly Allocator[],
  productIds: readonly string[],
): Allocator | undefined {
  const defaults = productIds.map((id) => allocators.find((entry) => entry.default && serves(entry, id)));
  const first = defaults[0];
  if (first !== undefined && defaults.every((entry) => entry?.id === first.id)) return first;
  return allocators.find((entry) => entry.origin === "PLATFORM");
}

const DEFAULT = "";

interface AllocateValues {
  readonly mode: AllocationMode;
  readonly allocator: string;
  readonly fill_unmatched: boolean;
}

export function AllocateDialog({
  gameId,
  album,
  products,
  onPlan,
  onClose,
}: {
  readonly gameId: string;
  readonly album: Album;
  readonly products: readonly Product[];
  /** Shows the plan of the allocation Job. */
  readonly onPlan: (jobId: string) => void;
  readonly onClose: () => void;
}) {
  const { message } = App.useApp();
  const fail = useWriteFailure();
  const [key] = useState(() => crypto.randomUUID());
  const [form] = Form.useForm<AllocateValues>();
  const allocators = useAllocators(gameId);
  const allocate = useAllocateAlbum(gameId, album.id);
  const [finding, setFinding] = useState(false);
  const productIds = albumProducts(album, products);
  const list = allocators.data?.items ?? [];
  const usable = list.filter((entry) => productIds.some((id) => serves(entry, id)));
  const fallback = defaultAllocator(list, productIds);

  const submit = async () => {
    const values = await validValues(form);
    if (values === undefined) return;
    allocate.mutate(
      {
        request: {
          mode: values.mode,
          ...(values.fill_unmatched ? { fill_unmatched: true } : {}),
          ...(values.allocator === DEFAULT ? {} : { allocator: values.allocator }),
        },
        key,
      },
      {
        onSuccess: (job) => {
          onPlan(job.id);
          onClose();
        },
        onError: fail,
      },
    );
  };
  const findLatest = async () => {
    setFinding(true);
    try {
      const job = await fetchLatestPlan(gameId, album.id);
      if (job === null) void message.info("这本册还没有成功的分配方案");
      else {
        onPlan(job.id);
        onClose();
      }
    } catch (error) {
      void message.error(errorTitle(error));
    } finally {
      setFinding(false);
    }
  };

  return (
    <Modal
      open
      title="自动分配"
      onCancel={onClose}
      destroyOnHidden
      footer={
        <Flex justify="space-between">
          <Button loading={finding} onClick={() => void findLatest()}>
            找回最近的方案
          </Button>
          <Flex gap="small">
            <Button onClick={onClose}>取消</Button>
            <Button type="primary" loading={allocate.isPending} onClick={() => void submit()}>
              开始分配
            </Button>
          </Flex>
        </Flex>
      }
    >
      <Form<AllocateValues>
        form={form}
        layout="vertical"
        initialValues={{ mode: "EMPTY_ONLY", allocator: DEFAULT, fill_unmatched: false }}
      >
        <Form.Item label="模式" name="mode">
          <Radio.Group
            options={(["EMPTY_ONLY", "ALL"] as const).map((mode) => ({
              value: mode,
              label: ALLOCATION_MODE[mode].title,
            }))}
          />
        </Form.Item>
        <Form.Item
          label="按条件补齐"
          name="fill_unmatched"
          valuePropName="checked"
          extra="同名的件优先；开启后，没有同名件的槽改按条件挑满足规格的件"
        >
          <Switch aria-label="按条件补齐" />
        </Form.Item>
        <Form.Item label="算子" name="allocator" extra="分配完成后先预览方案，确认后才写进册">
          <Select
            aria-label="算子"
            loading={allocators.isPending}
            options={[
              { value: DEFAULT, label: fallback ? `默认（${fallback.title}）` : "默认" },
              ...usable.map((entry) => ({ value: entry.id, label: entry.title })),
            ]}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}

export function ExportDialog({
  gameId,
  albumId,
  exporter,
  contract,
  releaseFormats,
  archiveFormats,
  slots,
  onExport,
  onClose,
}: {
  readonly gameId: string;
  readonly albumId: string;
  /** The album's own exporter, the default format (ADR-0042 §10); other formats are projections. */
  readonly exporter: string;
  readonly contract: boolean;
  readonly releaseFormats: readonly string[];
  readonly archiveFormats: readonly string[];
  readonly slots: readonly Slot[];
  /** Watches the export Job. */
  readonly onExport: (jobId: string) => void;
  readonly onClose: () => void;
}) {
  const fail = useWriteFailure();
  const request = useRef<{ body: string; key: string } | undefined>(undefined);
  const [form] = Form.useForm<{
    format: string;
    compress: boolean;
    slot: string;
    codec: AlbumImageExport["format"];
    quality: number;
  }>();
  const useAssetPack = Form.useWatch("format", form) === "asset-pack";
  const compress = Form.useWatch("compress", form);
  const exporters = useExporters(gameId);
  const start = useExportAlbum(gameId, albumId);
  const released = releaseFormats.length > 0;
  const choices = released
    ? archiveFormats.map((format) => ({
        format,
        title: exporters.data?.items.find((entry) => entry.format === format)?.title ?? format,
      }))
    : (exporters.data?.items ?? []).filter((entry) => entry.release_formats === undefined);
  const first = choices.find((entry) => entry.format === exporter)?.format ?? choices[0]?.format;

  const submit = async () => {
    if (first === undefined) return;
    const values = await validValues(form);
    if (values === undefined) return;
    const { format, slot, codec, quality } = values;
    const imageExport =
      !released && format === "asset-pack" && values.compress ? { slot_id: slot, format: codec, quality } : undefined;
    const body = JSON.stringify({ format, imageExport });
    const key = request.current?.body === body ? request.current.key : crypto.randomUUID();
    request.current = { body, key };
    start.mutate(
      { format, key, ...(imageExport === undefined ? {} : { imageExport }) },
      {
        onSuccess: (job) => {
          onExport(job.id);
          onClose();
        },
        onError: fail,
      },
    );
  };

  return (
    <Modal
      open
      title="导出"
      okText="开始导出"
      confirmLoading={start.isPending}
      okButtonProps={{ disabled: first === undefined }}
      onOk={() => void submit()}
      onCancel={onClose}
      destroyOnHidden
    >
      {exporters.isError && !released ? (
        <Alert type="error" showIcon title={errorTitle(exporters.error)} />
      ) : released && archiveFormats.length === 0 ? (
        <Alert type="warning" showIcon title="此旧发布没有固定归档，请复制为草稿后重新发布" />
      ) : first === undefined ? (
        <Skeleton active paragraph={{ rows: 1 }} />
      ) : (
        <Form
          form={form}
          layout="vertical"
          initialValues={{ format: first, compress: false, codec: "JPEG", quality: 85 }}
        >
          {released && (
            <Alert
              type="info"
              showIcon
              title={contract ? "下载按游戏合同固定的素材包" : "下载发布时固定的归档包"}
              description={
                contract
                  ? "登记素材与图片编码已在发布时按合同固定，重复下载返回同一份文件。"
                  : "重复下载返回同一份文件。格式与编码已经在发布时确定。"
              }
            />
          )}
          <Form.Item hidden={contract} label="格式" name="format" rules={[{ required: true, message: "请选择格式" }]}>
            <Select aria-label="格式" options={choices.map((entry) => ({ value: entry.format, label: entry.title }))} />
          </Form.Item>
          {!released && !contract && useAssetPack && slots.length > 0 && (
            <Form.Item label="压缩指定图片册位" name="compress" valuePropName="checked">
              <Switch aria-label="压缩指定图片册位" />
            </Form.Item>
          )}
          {useAssetPack && compress && (
            <>
              <Form.Item label="册位" name="slot" rules={[{ required: true, message: "请选择图片册位" }]}>
                <Select aria-label="册位" options={slots.map((slot) => ({ value: slot.id, label: slot.name }))} />
              </Form.Item>
              <Form.Item label="图片格式" name="codec" rules={[{ required: true }]}>
                <Select
                  aria-label="图片格式"
                  options={[
                    { value: "JPEG", label: "JPEG" },
                    { value: "WEBP", label: "WebP" },
                  ]}
                />
              </Form.Item>
              <Form.Item
                label="图片质量"
                name="quality"
                rules={[{ required: true, type: "integer", min: 1, max: 100 }]}
              >
                <InputNumber aria-label="图片质量" min={1} max={100} precision={0} />
              </Form.Item>
            </>
          )}
        </Form>
      )}
    </Modal>
  );
}
