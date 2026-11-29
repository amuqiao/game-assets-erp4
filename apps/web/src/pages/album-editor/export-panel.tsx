// The export being watched (ADR-0026 §5, ADR-0036 册编辑): the export Job (J2, polled every 2 seconds until it
// finishes). Done, it lists `result.files[]`, each downloaded through J12 (an expired file, `410`, asks for a new
// export). Refused by the exporter (`ALBUM_EXPORT_REJECTED`), it lists every problem of `failure.problems[]`, each
// locating its cell (or slot) in the editor; `ALBUM_CHANGED` (the album changed while the export waited) asks for a new
// export; any other failure shows its title.
import { DownloadOutlined } from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { Alert, Button, Flex, Spin, Typography, theme } from "antd";
import type { ReactNode } from "react";
import { errorTitle } from "../../api/client.ts";
import { isUnfinished, jobFilesOf, NO_FILES_SHELL, useJob } from "../../api/queries/jobs.ts";
import { formatBytes, shortCode } from "../../lib/format.ts";
import { isFileExpired, jobFileUrl } from "../../lib/urls.ts";

type ExportProblem = components["schemas"]["ExportProblem"];

export const EXPIRED_MESSAGE = "文件已过期，请重新导出";
export const CHANGED_MESSAGE = "册在导出期间被修改，请重新导出";

/** Problems carry no id; their order is the exporter's and fixed for the Job, so their place in it is their key. */
const numbered = (problems: readonly ExportProblem[]) => problems.map((problem, at) => ({ problem, key: String(at) }));

export interface ExportPanelProps {
  readonly gameId: string;
  readonly jobId: string;
  /** Where a problem is in words (「#3 名称 · 第 2 格」), or null when it names neither a cell nor a slot. */
  readonly where: (problem: ExportProblem) => string | null;
  /** Selects the problem's cell (or its slot's first cell) and scrolls it into view. */
  readonly onLocate: (problem: ExportProblem) => void;
  readonly onClose: () => void;
}

export function ExportPanel({ gameId, jobId, where, onLocate, onClose }: ExportPanelProps) {
  const { token } = theme.useToken();
  const job = useJob(gameId, jobId);

  let body: ReactNode;
  if (job.isError) body = <Alert type="error" showIcon title={errorTitle(job.error)} />;
  else if (job.data === undefined || isUnfinished(job.data))
    body = (
      <Flex gap="small" align="center">
        <Spin size="small" />
        <Typography.Text>正在导出…</Typography.Text>
      </Flex>
    );
  else if (job.data.state === "SUCCEEDED") {
    const files = jobFilesOf(job.data);
    body =
      files === null ? (
        <Alert type="error" showIcon title={NO_FILES_SHELL} />
      ) : (
        <Flex vertical gap={4} role="list" aria-label="导出的文件">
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
  } else {
    const failure = job.data.failure;
    const problems = failure?.problems ?? [];
    body =
      failure?.code === "ALBUM_CHANGED" ? (
        <Alert type="warning" showIcon title={CHANGED_MESSAGE} />
      ) : (
        <Alert
          type="error"
          showIcon
          title={failure?.title ?? "导出没有完成"}
          description={
            problems.length === 0 ? (
              failure?.hint
            ) : (
              <ul aria-label="导出问题" style={{ margin: 0, paddingInlineStart: token.paddingMD }}>
                {numbered(problems).map(({ problem, key }) => {
                  const place = where(problem);
                  return (
                    <li key={key}>
                      {place === null ? null : (
                        <Typography.Link onClick={() => onLocate(problem)}>{place}</Typography.Link>
                      )}
                      {place === null ? "" : "："}
                      {problem.message}
                    </li>
                  );
                })}
              </ul>
            )
          }
        />
      );
  }

  return (
    <Flex
      vertical
      gap="small"
      role="region"
      aria-label="导出"
      style={{ padding: token.paddingSM, border: `1px solid ${token.colorBorderSecondary}`, borderRadius: 8 }}
    >
      <Flex justify="space-between" align="center">
        <Typography.Text strong>导出</Typography.Text>
        <Typography.Text type="secondary">Job {shortCode(jobId)}</Typography.Text>
      </Flex>
      <div style={{ maxHeight: 320, overflowY: "auto" }}>{body}</div>
      {job.data !== undefined && !isUnfinished(job.data) ? (
        <div>
          <Button size="small" onClick={onClose}>
            关闭
          </Button>
        </div>
      ) : null}
    </Flex>
  );
}
