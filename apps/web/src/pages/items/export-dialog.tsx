// 下载原件 of the item library (ADR-0010 §1 导出判据, ADR-0040 I10): the ZIP of the selected items' originals is an
// `items:export` Job; this dialog watches it (J2, polled every 2 seconds until it finishes) and then offers its
// `result.files[]` through J12 as plain links, so the browser streams the download. An expired file asks for a new
// export; a failed Job shows its failure's title (`ITEM_EXPORT_TOO_LARGE`, `ITEM_CONTENT_MISSING`…).
import { DownloadOutlined } from "@ant-design/icons";
import { Alert, Button, Flex, Modal, Spin, Typography } from "antd";
import type { ReactNode } from "react";
import { errorTitle } from "../../api/client.ts";
import { isUnfinished, jobFilesOf, NO_FILES_SHELL, useJob } from "../../api/queries/jobs.ts";
import { formatBytes } from "../../lib/format.ts";
import { isFileExpired, jobFileUrl } from "../../lib/urls.ts";

export const EXPIRED_MESSAGE = "文件已过期，请重新下载";

export function ExportDialog({
  gameId,
  jobId,
  count,
  onClose,
  title = "下载原件",
}: {
  readonly gameId: string;
  readonly jobId: string;
  readonly count: number;
  readonly onClose: () => void;
  readonly title?: string;
}) {
  const job = useJob(gameId, jobId);
  let body: ReactNode;
  if (job.isError) body = <Alert type="error" showIcon title={errorTitle(job.error)} />;
  else if (job.data === undefined || isUnfinished(job.data))
    body = (
      <Flex gap="small" align="center">
        <Spin size="small" />
        <Typography.Text>正在打包 {count} 件资源…</Typography.Text>
      </Flex>
    );
  else if (job.data.state === "SUCCEEDED") {
    const files = jobFilesOf(job.data);
    body =
      files === null ? (
        <Alert type="error" showIcon title={NO_FILES_SHELL} />
      ) : (
        <Flex vertical gap={4} role="list" aria-label="下载的文件">
          {files.map((file) => (
            <Flex key={file.name} role="listitem" align="center" gap="small">
              {isFileExpired(file.expires_at) ? (
                <>
                  <Button size="small" icon={<DownloadOutlined />} disabled>
                    {file.name}
                  </Button>
                  <Typography.Text type="warning">{EXPIRED_MESSAGE}</Typography.Text>
                </>
              ) : (
                <Button
                  size="small"
                  type="primary"
                  icon={<DownloadOutlined />}
                  href={jobFileUrl(gameId, jobId, file.name)}
                  download={file.name}
                >
                  {file.name}
                </Button>
              )}
              <Typography.Text type="secondary">{formatBytes(file.size_bytes)}</Typography.Text>
            </Flex>
          ))}
        </Flex>
      );
  } else
    body = (
      <Alert
        type="error"
        showIcon
        title={job.data.failure?.title ?? "打包没有完成"}
        description={job.data.failure?.hint ?? undefined}
      />
    );
  return (
    <Modal open title={title} onCancel={onClose} footer={<Button onClick={onClose}>关闭</Button>}>
      {body}
    </Modal>
  );
}
