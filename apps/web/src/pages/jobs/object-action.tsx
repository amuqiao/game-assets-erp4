// An object-action Job's result and failure (ADR-0014 §3, ADR-0026 §3, §5), shown in 产出 of the Job detail instead
// of items: an allocation sums its plan up (mode, allocator, how many entries replace, fill or stay empty) and opens
// the album to preview it; an export lists its files, each downloaded through J12 (an expired file, `410`, asks for a
// new export). An export the exporter refused lists `failure.problems[]`, each linking to its cell in the editor.
import { DownloadOutlined } from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { Link } from "@tanstack/react-router";
import { Alert, Button, Descriptions, Flex, Typography, theme } from "antd";
import { allocationResult, assignmentCounts, useAllocators } from "../../api/queries/albums.ts";
import { type Job, jobFilesOf, NO_FILES_SHELL } from "../../api/queries/jobs.ts";
import { ALLOCATION_MODE, ASSIGNMENT_KIND } from "../../dicts/index.ts";
import { formatBytes } from "../../lib/format.ts";
import { isFileExpired, jobFileUrl } from "../../lib/urls.ts";

type ExportProblem = components["schemas"]["ExportProblem"];

/** Whether the Job is an action on an album (allocate, export) whose result this file shows. */
export const isAlbumAction = (job: Job): boolean =>
  job.target?.kind === "ALBUM" && ["allocate", "publish", "export"].includes(job.target.action);

function AllocationSummary({ gameId, job }: { readonly gameId: string; readonly job: Job }) {
  const allocators = useAllocators(gameId);
  const parsed = allocationResult.safeParse(job.result);
  if (!parsed.success) return <Alert type="error" showIcon title="结果不符合分配方案的格式" />;
  const result = parsed.data;
  const counts = assignmentCounts(result);
  const albumId = job.target?.id ?? "";
  return (
    <Flex vertical gap="small">
      <Descriptions
        size="small"
        column={1}
        items={[
          { key: "mode", label: "模式", children: ALLOCATION_MODE[result.mode].title },
          {
            key: "allocator",
            label: "算子",
            children: allocators.data?.items.find((entry) => entry.id === result.allocator)?.title ?? result.allocator,
          },
          {
            key: "counts",
            label: "条目",
            children: (["replace", "fill", "empty"] as const)
              .map((kind) => `${ASSIGNMENT_KIND[kind].title} ${counts[kind]}`)
              .join(" · "),
          },
        ]}
      />
      <div>
        <Link to="/games/$gameId/albums/$albumId" params={{ gameId, albumId }} search={{ plan: job.id }}>
          在册编辑里预览方案
        </Link>
      </div>
    </Flex>
  );
}

function ExportFiles({ gameId, job }: { readonly gameId: string; readonly job: Job }) {
  const files = jobFilesOf(job);
  if (files === null) return <Alert type="error" showIcon title={NO_FILES_SHELL} />;
  return (
    <Flex vertical gap={4} role="list" aria-label="导出的文件">
      {files.map((file) => (
        <Flex key={file.name} role="listitem" gap="small" align="center">
          {isFileExpired(file.expires_at) ? (
            <>
              <Button size="small" icon={<DownloadOutlined />} disabled>
                {file.name}
              </Button>
              <Typography.Text type="warning">文件已过期，请重新导出</Typography.Text>
            </>
          ) : (
            <Button
              size="small"
              icon={<DownloadOutlined />}
              href={jobFileUrl(gameId, job.id, file.name)}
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
}

/** 产出 of an album action: the plan's summary or the export's files; nothing before it succeeds. */
export function AlbumActionResult({ gameId, job }: { readonly gameId: string; readonly job: Job }) {
  if (job.state !== "SUCCEEDED")
    return <Typography.Text type="secondary">{job.state === "FAILED" ? "没有结果" : "完成后显示结果"}</Typography.Text>;
  if (job.target?.action === "publish")
    return (
      <Flex vertical gap="small">
        <Alert type="success" showIcon title="发布成功，归档包已固定" />
        <Link
          to="/games/$gameId/albums/$albumId"
          params={{ gameId, albumId: job.target.id }}
          search={{ publish: job.id }}
        >
          查看册与发布结果
        </Link>
      </Flex>
    );
  return job.target?.action === "allocate" ? (
    <AllocationSummary gameId={gameId} job={job} />
  ) : (
    <ExportFiles gameId={gameId} job={job} />
  );
}

/** Problems carry no id; their order is the exporter's and fixed for the Job, so their place in it is their key. */
const numbered = (problems: readonly ExportProblem[]) => problems.map((problem, at) => ({ problem, key: String(at) }));

/** The problems of a refused export, each linking to its cell (or slot) in the album's editor. */
export function FailureProblems({ gameId, job }: { readonly gameId: string; readonly job: Job }) {
  const { token } = theme.useToken();
  const problems = job.failure?.problems ?? [];
  if (problems.length === 0) return null;
  const albumId = job.target?.kind === "ALBUM" ? job.target.id : undefined;
  return (
    <ul aria-label="导出问题" style={{ margin: 0, paddingInlineStart: token.paddingMD }}>
      {numbered(problems).map(({ problem, key }) => {
        const where =
          problem.slot_index === undefined ? (problem.cell_id ? "格" : null) : `#${problem.slot_index + 1} 册位`;
        return (
          <li key={key}>
            {where !== null && albumId !== undefined ? (
              <>
                <Link
                  to="/games/$gameId/albums/$albumId"
                  params={{ gameId, albumId }}
                  search={problem.cell_id ? { cell: problem.cell_id } : {}}
                >
                  {where}
                </Link>
                ：
              </>
            ) : null}
            {problem.message}
          </li>
        );
      })}
    </ul>
  );
}
