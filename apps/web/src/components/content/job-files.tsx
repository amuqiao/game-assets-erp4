// 三处文件下载共用 J12。过期文件不生成链接，文件名换行展示且保留原下载名。
import { DownloadOutlined } from "@ant-design/icons";
import { Button, Flex, Typography } from "antd";
import type { JobFile } from "../../api/queries/jobs.ts";
import { formatBytes } from "../../lib/format.ts";
import { isFileExpired, jobFileUrl } from "../../lib/urls.ts";

export function JobFiles({
  gameId,
  jobId,
  files,
  purpose,
}: {
  readonly gameId: string;
  readonly jobId: string;
  readonly files: readonly JobFile[];
  readonly purpose: "export" | "original";
}) {
  const original = purpose === "original";
  if (files.length === 0) return <Typography.Text type="secondary">没有导出文件</Typography.Text>;
  return (
    <Flex vertical gap={4} role="list" aria-label={original ? "下载的文件" : "导出的文件"}>
      {files.map((file) => {
        const expired = isFileExpired(file.expires_at);
        return (
          <Flex wrap key={file.name} role="listitem" align="center" gap="small">
            <Button
              size="small"
              type={original && !expired ? "primary" : "default"}
              disabled={expired}
              style={{ maxWidth: "100%", height: "auto", textAlign: "start" }}
              icon={<DownloadOutlined />}
              {...(expired ? {} : { href: jobFileUrl(gameId, jobId, file.name), download: file.name })}
            >
              <span style={{ minWidth: 0, whiteSpace: "normal", overflowWrap: "anywhere" }}>{file.name}</span>
            </Button>
            <Typography.Text type="secondary">{formatBytes(file.size_bytes)}</Typography.Text>
            {expired && (
              <Typography.Text type="warning">
                {original ? "文件已过期，请重新下载" : "文件已过期，请重新导出"}
              </Typography.Text>
            )}
          </Flex>
        );
      })}
    </Flex>
  );
}
