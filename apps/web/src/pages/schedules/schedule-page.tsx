// A schedule on its own page, `/games/$gameId/schedules/$scheduleId` (ADR-0034 §4): the same detail body as the drawer,
// under a page header with the breadcrumb 定时生产 / <名称> and the schedule's actions. A ring's Job opens its own page.
import { getRouteApi, Link } from "@tanstack/react-router";
import { Alert, Breadcrumb, Result, Skeleton } from "antd";
import { ApiError, errorTitle } from "../../api/client.ts";
import { useSchedule } from "../../api/queries/schedules.ts";
import { splitRef } from "../../components/detail-drawer.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { ScheduleActions, ScheduleDetail } from "./schedule-detail.tsx";

const route = getRouteApi("/games/$gameId/schedules/$scheduleId");

/** The detail reads as on a wide drawer, not stretched across the page. */
const DETAIL_MAX_WIDTH = 960;

export function SchedulePage() {
  const { gameId, scheduleId } = route.useParams();
  const navigate = route.useNavigate();
  const schedule = useSchedule(gameId, scheduleId);
  if (schedule.isPending) return <Skeleton active style={{ padding: 16 }} paragraph={{ rows: 10 }} />;
  if (schedule.isError)
    return schedule.error instanceof ApiError && schedule.error.status === 404 ? (
      <Result status="404" title="没有这个定时生产" subTitle={schedule.error.title} />
    ) : (
      <Alert type="error" showIcon title={errorTitle(schedule.error)} style={{ margin: 16 }} />
    );
  return (
    <PageContainer
      breadcrumb={
        <Breadcrumb
          items={[
            {
              key: "schedules",
              title: (
                <Link to="/games/$gameId/schedules" params={{ gameId }}>
                  定时生产
                </Link>
              ),
            },
            { key: "schedule", title: schedule.data.name },
          ]}
        />
      }
      title={schedule.data.name}
      extra={<ScheduleActions gameId={gameId} schedule={schedule.data} />}
    >
      <div style={{ maxWidth: DETAIL_MAX_WIDTH }}>
        <ScheduleDetail
          gameId={gameId}
          schedule={schedule.data}
          open={(ref) => {
            const { kind, id } = splitRef(ref);
            if (kind !== "job") throw new Error(`a schedule links only to Jobs, not ${kind}`);
            void navigate({ to: "/games/$gameId/jobs/$jobId", params: { gameId, jobId: id } });
          }}
        />
      </div>
    </PageContainer>
  );
}
