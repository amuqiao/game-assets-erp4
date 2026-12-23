// 定时生产 (ADR-0036 §2, list template, table only): the place to manage schedules, not to create them (ADR-0017
// 背景: schedules are created in 新建生产's execution mode), so the header has no create button. The game's schedules are
// read whole (S1) and filtered here (ADR-0034 §1): name search, state (finished one-off schedules, DONE, hidden unless
// filtered in) and Job type. User schedules come first; the code's system schedules are folded at the page's end with
// their health. A row opens the schedule in the detail drawer, where its rings' Jobs open in turn.
import { getRouteApi } from "@tanstack/react-router";
import { Alert, Button, Collapse, Empty, Flex, Select, Skeleton, Typography } from "antd";
import type { ReactNode } from "react";
import { errorTitle } from "../../api/client.ts";
import { type JobType, useJobTypes, useProducts } from "../../api/queries/games.ts";
import { type Schedule, useSchedules } from "../../api/queries/schedules.ts";
import { ObjectDrawer, useDrawerHistory } from "../../components/detail-drawer.tsx";
import { type FilterChip, FilterChips } from "../../components/list/filter-chips.tsx";
import { Toolbar } from "../../components/list/toolbar.tsx";
import { type ListColumn, ListTable } from "../../components/list-table.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { SCHEDULE_STATE } from "../../dicts/index.ts";
import { describeRule } from "../../lib/schedule-rule.ts";
import { ConditionText, LastRun, ScheduleStateTag, TimeCell } from "./parts.tsx";
import { DEFAULT_STATES, SCHEDULE_STATES, type SchedulesSearch } from "./search.ts";

const route = getRouteApi("/games/$gameId/schedules");

const CLEARED: Partial<SchedulesSearch> = { q: undefined, state: undefined, type: undefined };

/** The schedules the URL's filters keep (DONE only when the state filter asks for it). */
export function filterSchedules(schedules: readonly Schedule[], search: SchedulesSearch): Schedule[] {
  const states: readonly string[] = search.state ?? DEFAULT_STATES;
  const q = search.q?.toLowerCase();
  return schedules.filter(
    (s) =>
      states.includes(s.state) &&
      (search.type === undefined || search.type.includes(s.job.type)) &&
      (q === undefined || s.name.toLowerCase().includes(q)),
  );
}

const sameStates = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((s) => b.includes(s));

export function SchedulesPage() {
  const { gameId } = route.useParams();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const schedules = useSchedules(gameId);
  const jobTypes = useJobTypes(gameId);
  const products = useProducts(gameId);
  const set = (patch: Partial<SchedulesSearch>) => void navigate({ search: (prev) => ({ ...prev, ...patch }) });
  const drawer = useDrawerHistory(
    search.open !== undefined,
    (next, options) =>
      void navigate({
        search: (prev) => ({ ...prev, open: next }),
        replace: options.replace,
        state: options.drawer === undefined ? {} : { drawer: options.drawer },
      }),
  );
  if (schedules.isPending || jobTypes.isPending || products.isPending)
    return <Skeleton active style={{ padding: 16 }} paragraph={{ rows: 8 }} />;
  if (schedules.isError || jobTypes.isError || products.isError)
    return (
      <Alert
        type="error"
        showIcon
        title={errorTitle(schedules.error ?? jobTypes.error ?? products.error)}
        style={{ margin: 16 }}
      />
    );

  const types = jobTypes.data.items;
  const productList = products.data.items;
  const typeTitle = (type: string) => types.find((t: JobType) => t.type === type)?.title ?? type;
  const all = schedules.data.items;
  const shown = filterSchedules(all, search);
  const user = shown.filter((s) => s.origin === "USER");
  const system = shown.filter((s) => s.origin === "SYSTEM");
  const now = Date.now();
  const open = (row: Schedule) => drawer.openFromList(`schedule:${row.id}`);

  const columns = (withHealth: boolean): ListColumn<Schedule>[] => [
    { key: "name", title: "名称", render: (_, row) => <Typography.Text strong>{row.name}</Typography.Text> },
    { key: "state", title: "状态", nowrap: true, render: (_, row) => <ScheduleStateTag schedule={row} /> },
    { key: "rule", title: "执行方式", render: (_, row) => describeRule(row.rule) },
    { key: "job", title: "Job 类型", render: (_, row) => typeTitle(row.job.type) },
    ...(withHealth
      ? [
          {
            key: "success",
            title: "最近成功",
            nowrap: true,
            render: (_: unknown, row: Schedule) =>
              row.health?.last_success_at == null ? (
                "从未成功"
              ) : (
                <TimeCell iso={row.health.last_success_at} now={now} />
              ),
          },
        ]
      : [
          {
            key: "condition",
            title: "条件",
            render: (_: unknown, row: Schedule) => (
              <ConditionText gameId={gameId} condition={row.condition} products={productList} />
            ),
          },
        ]),
    {
      key: "next",
      title: "下次执行",
      nowrap: true,
      render: (_, row) => <TimeCell iso={row.next_run_at} now={now} />,
    },
    { key: "last", title: "最近一次", nowrap: true, render: (_, row) => <LastRun schedule={row} now={now} /> },
  ];

  const chips: FilterChip[] = [
    ...(search.q ? [{ key: "q", label: `名称：${search.q}`, onClose: () => set({ q: undefined }) }] : []),
    ...(search.state
      ? [
          {
            key: "state",
            label: `状态：${search.state.map((s) => SCHEDULE_STATE[s].title).join("、")}`,
            onClose: () => set({ state: undefined }),
          },
        ]
      : []),
    ...(search.type
      ? [
          {
            key: "type",
            label: `Job 类型：${search.type.map(typeTitle).join("、")}`,
            onClose: () => set({ type: undefined }),
          },
        ]
      : []),
  ];

  const table = (rows: readonly Schedule[], key: string, withHealth: boolean) => (
    <ListTable<Schedule>
      dataSource={rows}
      total={rows.length}
      loading={false}
      columns={columns(withHealth)}
      rowKey={(row) => row.id}
      widthKey={`${gameId}:${key}`}
      onRowClick={open}
      activeRowKey={search.open?.startsWith("schedule:") ? search.open.slice("schedule:".length) : undefined}
    />
  );

  let body: ReactNode;
  if (all.length === 0)
    body = (
      <Empty description="还没有定时生产：在「新建生产」选择执行方式「一次性」或「重复」即创建">
        <Button
          type="primary"
          onClick={() => void navigate({ to: "/games/$gameId/production/new", params: { gameId } })}
        >
          新建生产
        </Button>
      </Empty>
    );
  else if (shown.length === 0)
    body = (
      <Empty description="没有符合条件的定时生产">
        <Button onClick={() => set(CLEARED)}>清除筛选</Button>
      </Empty>
    );
  else
    body = (
      <>
        {user.length > 0 ? (
          table(user, "schedules", false)
        ) : (
          <Empty description="没有符合条件的用户定时生产">
            <Button onClick={() => void navigate({ to: "/games/$gameId/production/new", params: { gameId } })}>
              新建生产
            </Button>
          </Empty>
        )}
        {system.length === 0 ? null : (
          <Collapse
            size="small"
            items={[
              {
                key: "system",
                label: `系统定时生产（${system.length}）`,
                children: table(system, "schedules-system", true),
              },
            ]}
          />
        )}
      </>
    );

  return (
    <PageContainer surface title="定时生产">
      <Flex vertical gap="small">
        <Toolbar
          search={{
            value: search.q ?? "",
            placeholder: "搜索名称",
            onSearch: (q) => set({ q: q === "" ? undefined : q }),
          }}
          filters={
            <>
              <Select<string[]>
                aria-label="状态"
                mode="multiple"
                style={{ minWidth: 200 }}
                maxTagCount={1}
                maxTagPlaceholder={(rest) => `另 ${rest.length} 种状态`}
                value={[...(search.state ?? DEFAULT_STATES)]}
                options={SCHEDULE_STATES.map((s) => ({ value: s, label: SCHEDULE_STATE[s].title }))}
                onChange={(next) =>
                  set({
                    state:
                      next.length === 0 || sameStates(next, DEFAULT_STATES)
                        ? undefined
                        : (next as SchedulesSearch["state"]),
                  })
                }
              />
              <Select<string[]>
                aria-label="Job 类型"
                mode="multiple"
                allowClear
                placeholder="Job 类型"
                style={{ minWidth: 160 }}
                maxTagCount="responsive"
                value={search.type ? [...search.type] : []}
                options={[...new Set(all.map((s) => s.job.type))].map((type) => ({
                  value: type,
                  label: typeTitle(type),
                }))}
                onChange={(next) => set({ type: next.length === 0 ? undefined : next })}
              />
            </>
          }
        />
        <FilterChips chips={chips} onClearAll={() => set(CLEARED)} />
        {body}
      </Flex>
      <ObjectDrawer gameId={gameId} openRef={search.open} history={drawer} />
    </PageContainer>
  );
}
