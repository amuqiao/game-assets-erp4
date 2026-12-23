import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Alert, Button, Flex, Spin, Typography } from "antd";
import { useEffect } from "react";
import { errorTitle } from "../../api/client.ts";
import { refreshAlbum } from "../../api/queries/albums.ts";
import { isUnfinished, useJob } from "../../api/queries/jobs.ts";

export function PublishPanel({
  gameId,
  albumId,
  jobId,
  onClose,
}: {
  readonly gameId: string;
  readonly albumId: string;
  readonly jobId: string;
  readonly onClose: () => void;
}) {
  const client = useQueryClient();
  const job = useJob(gameId, jobId);
  const finished = job.data !== undefined && !isUnfinished(job.data);
  useEffect(() => {
    if (finished) void refreshAlbum(client, gameId, albumId);
  }, [finished, client, gameId, albumId]);
  return (
    <Flex vertical gap="small" role="region" aria-label="发布任务">
      <Typography.Text strong>发布任务</Typography.Text>
      <Link to="/games/$gameId/jobs/$jobId" params={{ gameId, jobId }}>
        查看任务详情
      </Link>
      {job.isError ? (
        <Alert type="error" showIcon title={errorTitle(job.error)} />
      ) : !finished ? (
        <Flex gap="small" align="center">
          <Spin size="small" />
          <Typography.Text>正在生成发布包…</Typography.Text>
        </Flex>
      ) : job.data?.state === "SUCCEEDED" ? (
        <Alert type="success" showIcon title="发布成功" description="归档包已固定，可从册中导出。" />
      ) : (
        <Alert
          type="error"
          showIcon
          title={job.data?.failure?.title ?? "发布没有完成"}
          description={job.data?.failure?.hint ?? "确认草稿内容后重新审核发布。"}
        />
      )}
      {finished ? (
        <Button size="small" onClick={onClose}>
          关闭
        </Button>
      ) : null}
    </Flex>
  );
}
