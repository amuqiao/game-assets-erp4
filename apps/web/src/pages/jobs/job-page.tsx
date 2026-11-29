// A Job on its own page, `/games/$gameId/jobs/$jobId` (ADR-0034 §4): the same detail body as the drawer, under a page
// header with the breadcrumb 生产记录 / <类型> and the Job's actions. Related objects open their own pages (a push).
import { getRouteApi, Link } from "@tanstack/react-router";
import { Alert, Breadcrumb, Result, Skeleton } from "antd";
import { ApiError, errorTitle } from "../../api/client.ts";
import { useJobTypes } from "../../api/queries/games.ts";
import { useJob } from "../../api/queries/jobs.ts";
import { splitRef } from "../../components/detail-drawer.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { JobActions, JobDetail } from "./job-detail.tsx";
import { jobTypeTitle } from "./parts.tsx";

const route = getRouteApi("/games/$gameId/jobs/$jobId");

/** The detail reads as on a wide drawer, not stretched across the page. */
const DETAIL_MAX_WIDTH = 960;

export function JobPage() {
  const { gameId, jobId } = route.useParams();
  const navigate = route.useNavigate();
  const job = useJob(gameId, jobId);
  const jobTypes = useJobTypes(gameId);
  if (job.isPending) return <Skeleton active style={{ padding: 16 }} paragraph={{ rows: 10 }} />;
  if (job.isError)
    return job.error instanceof ApiError && job.error.status === 404 ? (
      <Result status="404" title="没有这个 Job" subTitle={job.error.title} />
    ) : (
      <Alert type="error" showIcon title={errorTitle(job.error)} style={{ margin: 16 }} />
    );
  const title = jobTypeTitle(jobTypes.data?.items, job.data.type);
  return (
    <PageContainer
      breadcrumb={
        <Breadcrumb
          items={[
            {
              key: "jobs",
              title: (
                <Link to="/games/$gameId/jobs" params={{ gameId }}>
                  生产记录
                </Link>
              ),
            },
            { key: "job", title },
          ]}
        />
      }
      title={title}
      extra={<JobActions gameId={gameId} job={job.data} />}
    >
      <div style={{ maxWidth: DETAIL_MAX_WIDTH }}>
        <JobDetail
          gameId={gameId}
          job={job.data}
          open={(ref) => {
            const { kind, id } = splitRef(ref);
            void (kind === "item"
              ? navigate({ to: "/games/$gameId/items/$itemId", params: { gameId, itemId: id } })
              : navigate({ to: "/games/$gameId/jobs/$jobId", params: { gameId, jobId: id } }));
          }}
        />
      </div>
    </PageContainer>
  );
}
