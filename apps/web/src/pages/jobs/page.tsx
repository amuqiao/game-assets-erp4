// 生产记录 (ADR-0036 §2, list template, can show cards): root Jobs of the public types by default (J1 `root_only`,
// `visibility`), a row unfolding its children (`parent_job_id`); filters for type, state, source, time and the item a
// Job took or made; the page polls every 2 seconds while a shown Job is unfinished and stops once all have finished. The
// output column shows the first output's thumbnail and name, read for the whole page with one `items:search { id[] }`.
// A row or a card opens the Job in the detail drawer; outputs and the Job's tree open inside it; j / k and ↑ / ↓ move
// through the rows (ADR-0034 §5) and 「常用视图」 keeps named filter / view combinations. Rows and cards can be selected
// across pages for batch 重试, 取消 and 标记已处理 (one result per Job).
import { getRouteApi } from "@tanstack/react-router";
import { Alert, Button, Empty, Flex, Skeleton, Table, Tooltip, Typography } from "antd";
import type { ReactNode } from "react";
import { errorTitle } from "../../api/client.ts";
import { useAlbums } from "../../api/queries/albums.ts";
import { type JobType, useJobTypes, useProducts } from "../../api/queries/games.ts";
import { type Job, type JobListQuery, useJobs } from "../../api/queries/jobs.ts";
import { ObjectDrawer, useDrawerHistory } from "../../components/detail-drawer.tsx";
import { BatchBar } from "../../components/list/batch-bar.tsx";
import { CardGrid } from "../../components/list/card-grid.tsx";
import { FilterChips } from "../../components/list/filter-chips.tsx";
import { SavedViews } from "../../components/list/saved-views.tsx";
import { Toolbar } from "../../components/list/toolbar.tsx";
import { useRowCursor } from "../../components/list/use-row-cursor.ts";
import { useSelection } from "../../components/list/use-selection.ts";
import { type ListColumn, ListTable } from "../../components/list-table.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { JobTypeKey } from "../../components/production/job-reference.tsx";
import { formatAbsolute, formatElapsed, formatRelative, shortCode } from "../../lib/format.ts";
import { JobBatchActions } from "./batch.tsx";
import { CLEARED, filterChips, MoreFilters, StateFilter, TargetFilter, TypeFilter } from "./filters.tsx";
import {
  callKeyTitle,
  JobSource,
  JobStateTag,
  jobTypeTitle,
  OutputCell,
  OutputCover,
  useFirstOutputs,
} from "./parts.tsx";
import { RecordIdentity, RecordProducts, recordTitle, useRecordItems } from "./record-identity.tsx";
import { type JobsSearch, jobsViewOf, jobsViewSearch, PAGE_SIZE } from "./search.ts";

const route = getRouteApi("/games/$gameId/jobs");

/** The list query of the URL state: roots only unless looking a Job up by an item (a child may have used it). */
export function listQuery(search: JobsSearch): JobListQuery {
  const itemRef =
    search.item === undefined
      ? {}
      : search.item_role === "input"
        ? { input_ref_kind: "ITEM" as const, input_ref_id: search.item }
        : { output_ref_kind: "ITEM" as const, output_ref_id: search.item };
  return {
    root_only: search.item === undefined,
    visibility: search.internal ? ["PUBLIC", "INTERNAL"] : ["PUBLIC"],
    ...(search.type ? { type: search.type } : {}),
    ...(search.state ? { state: search.state } : {}),
    ...(search.source ? { source: search.source } : {}),
    ...(search.from ? { created_at_from: search.from } : {}),
    ...(search.handled === undefined ? {} : { handled: search.handled }),
    ...(search.q ? { q: search.q } : {}),
    ...(search.output_type ? { output_type: search.output_type } : {}),
    ...(search.output_type_known === undefined ? {} : { output_type_known: search.output_type_known }),
    ...itemRef,
    sort: ["-created_at"],
    page: search.page ?? 1,
    page_size: PAGE_SIZE,
  };
}

function TimeCell({ iso, now }: { readonly iso: string; readonly now: number }) {
  return (
    <Tooltip title={formatAbsolute(iso)}>
      <span>{formatRelative(iso, now)}</span>
    </Tooltip>
  );
}

/**
 * An unfolded row: the Job's children, polled while any is unfinished; a child opens in the drawer. Children of
 * internal types (pure sub-steps such as build / measure) show only with 「含内部类型」, like the roots.
 */
function JobChildren({
  gameId,
  parent,
  jobTypes,
  internal,
  onOpen,
}: {
  readonly gameId: string;
  readonly parent: Job;
  readonly jobTypes: readonly JobType[];
  readonly internal: boolean;
  readonly onOpen: (job: Job) => void;
}) {
  const products = useProducts(gameId);
  const children = useJobs(gameId, {
    parent_job_id: parent.id,
    visibility: internal ? ["PUBLIC", "INTERNAL"] : ["PUBLIC"],
    sort: ["created_at"],
    page_size: 200,
  });
  const outputs = useFirstOutputs(gameId, children.data?.items ?? []);
  if (children.isPending) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (children.isError) return <Alert type="error" showIcon title={errorTitle(children.error)} />;
  return (
    <Table<Job>
      aria-label="子 Job"
      size="small"
      pagination={false}
      rowKey="id"
      dataSource={children.data.items}
      locale={{ emptyText: internal ? "没有子 Job" : "子 Job 都是内部类型；在筛选里勾选「含内部类型」查看" }}
      onRow={(row) => ({ style: { cursor: "pointer" }, onClick: () => onOpen(row) })}
      columns={[
        {
          key: "type",
          title: "子 Job",
          render: (_, row) => (
            <Flex gap={4}>
              <Typography.Text>{jobTypeTitle(jobTypes, row.type)}</Typography.Text>
              <Typography.Text type="secondary">{callKeyTitle(row.call_key)}</Typography.Text>
              <JobTypeKey type={row.type} />
            </Flex>
          ),
        },
        { key: "state", title: "状态", render: (_, row) => <JobStateTag job={row} /> },
        {
          key: "output",
          title: "产出",
          render: (_, row) => (
            <OutputCell gameId={gameId} job={row} items={outputs.data} products={products.data?.items ?? []} />
          ),
        },
        {
          key: "elapsed",
          title: "耗时",
          align: "right",
          render: (_, row) => formatElapsed(row.started_at, row.finished_at) ?? "—",
        },
      ]}
    />
  );
}

export function JobsPage() {
  const { gameId } = route.useParams();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const jobTypes = useJobTypes(gameId);
  const products = useProducts(gameId);
  const jobs = useJobs(gameId, listQuery(search));
  const rows = jobs.data?.items ?? [];
  const outputs = useRecordItems(gameId, rows);
  const albumIds = [...new Set(rows.flatMap((row) => (row.target?.kind === "ALBUM" ? [row.target.id] : [])))].sort();
  const albums = useAlbums(gameId, { id: albumIds, page_size: PAGE_SIZE }, albumIds.length > 0);
  const albumNames = new Map(albums.data?.items.map((a) => [a.id, a.name]));
  const identity = (row: Job) =>
    (row.target?.kind === "ALBUM" ? albumNames.get(row.target.id) : undefined) ??
    recordTitle(row, outputs.data, jobTypeTitle(jobTypes.data?.items ?? [], row.type));
  const selection = useSelection<Job>("jobs", rows, (row) => row.id);
  const set = (patch: Partial<JobsSearch>, resetPage = true) =>
    void navigate({ search: (prev) => ({ ...prev, ...(resetPage ? { page: undefined } : {}), ...patch }) });
  const drawer = useDrawerHistory(
    search.open !== undefined,
    (next, options) =>
      void navigate({
        search: (prev) => ({ ...prev, open: next }),
        replace: options.replace,
        state: options.drawer === undefined ? {} : { drawer: options.drawer },
      }),
  );
  const openId = search.open?.startsWith("job:") ? search.open.slice(4) : undefined;
  const cursor = useRowCursor({
    keys: rows.map((row) => row.id),
    drawerOpen: search.open !== undefined,
    openKey: openId,
    onOpen: (id) => drawer.openFromList(`job:${id}`),
  });

  if (jobTypes.isPending || products.isPending)
    return <Skeleton active style={{ padding: 16 }} paragraph={{ rows: 8 }} />;
  if (jobTypes.isError)
    return <Alert type="error" showIcon title={errorTitle(jobTypes.error)} style={{ margin: 16 }} />;
  if (products.isError)
    return <Alert type="error" showIcon title={errorTitle(products.error)} style={{ margin: 16 }} />;

  const types = jobTypes.data.items;
  const productList = products.data.items;
  const now = Date.now();
  const columns: ListColumn<Job>[] = [
    {
      key: "identity",
      title: "对象与执行短码",
      render: (_, row) => (
        <RecordIdentity job={row} title={identity(row)} onOpen={() => drawer.openFromList(`job:${row.id}`)} />
      ),
    },
    {
      key: "product",
      title: "产品 / 类别",
      render: (_, row) => <RecordProducts job={row} items={outputs.data} products={productList} />,
    },
    {
      key: "type",
      title: "执行动作",
      render: (_, row) => <Typography.Text>{jobTypeTitle(types, row.type)}</Typography.Text>,
    },
    { key: "state", title: "状态", nowrap: true, render: (_, row) => <JobStateTag job={row} /> },
    {
      key: "output",
      title: "结果",
      render: (_, row) => (
        <Flex vertical gap={4} style={{ minWidth: 125, maxWidth: "clamp(140px, calc(100vw - 570px), 260px)" }}>
          <Typography.Link
            href="#"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              drawer.openFromList(
                row.state === "SUCCEEDED" && row.outputs.first?.ref_kind === "ITEM"
                  ? `item:${row.outputs.first.ref_id}`
                  : `job:${row.id}`,
              );
            }}
          >
            <OutputCell gameId={gameId} job={row} items={outputs.data} products={productList} />
          </Typography.Link>
          {row.state === "FAILED" ? (
            <Typography.Link
              href="#"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                drawer.openFromList(`job:${row.id}`);
              }}
            >
              {row.child_count > 0 ? "查看原因与子流程成果" : "查看失败原因"}
            </Typography.Link>
          ) : null}
        </Flex>
      ),
    },
    { key: "source", responsive: ["xl"], title: "触发来源", nowrap: true, render: (_, row) => <JobSource job={row} /> },
    {
      key: "created_at",
      responsive: ["lg"],
      title: "创建时间",
      nowrap: true,
      render: (_, row) => <TimeCell iso={row.created_at} now={now} />,
    },
    {
      key: "elapsed",
      responsive: ["xl"],
      title: "耗时",
      nowrap: true,
      align: "right",
      render: (_, row) => formatElapsed(row.started_at, row.finished_at) ?? "—",
    },
  ];
  const chips = filterChips(search, types, set, productList);
  const page = {
    current: search.page ?? 1,
    pageSize: PAGE_SIZE,
    onChange: (next: number) => set({ page: next }, false),
  };
  const view = search.view ?? "table";
  const open = (job: Job) => drawer.openFromList(`job:${job.id}`);

  let body: ReactNode;
  if (jobs.isError) body = <Alert type="error" showIcon title={errorTitle(jobs.error)} />;
  else if (!jobs.isPending && jobs.data.total === 0)
    body =
      chips.length > 0 ? (
        <Empty description="没有符合条件的 Job">
          <Button onClick={() => set(CLEARED)}>清除筛选</Button>
        </Empty>
      ) : (
        <Empty description="还没有 Job：从「新建生产」开始">
          <Button
            type="primary"
            onClick={() => void navigate({ to: "/games/$gameId/production/new", params: { gameId } })}
          >
            新建生产
          </Button>
        </Empty>
      );
  else if (view === "card")
    body = (
      <CardGrid<Job>
        dataSource={rows}
        total={jobs.data?.total ?? 0}
        loading={jobs.isPending}
        rowKey={(row) => row.id}
        cover={(row) => (
          <OutputCover
            gameId={gameId}
            job={row}
            items={outputs.data}
            products={productList}
            product={productList.find(
              (p) =>
                p.id ===
                (Array.isArray(row.basis.output_types) && row.basis.output_types.length === 1
                  ? row.basis.output_types[0]
                  : undefined),
            )}
          />
        )}
        title={(row) => identity(row)}
        meta={(row) => `${jobTypeTitle(types, row.type)} · #${shortCode(row.id)}`}
        status={(row) => (
          <Flex gap={4} wrap align="center">
            <RecordProducts job={row} items={outputs.data} products={productList} />
            <JobStateTag job={row} />
          </Flex>
        )}
        onOpen={open}
        activeKey={cursor}
        page={page}
        selection={selection}
      />
    );
  else
    body = (
      <ListTable<Job>
        dataSource={rows}
        total={jobs.data?.total ?? 0}
        loading={jobs.isPending}
        columns={columns}
        rowKey={(row) => row.id}
        widthKey={`${gameId}:jobs`}
        onRowClick={open}
        activeRowKey={cursor}
        page={page}
        selection={selection}
        expandable={{
          rowExpandable: (row) => row.child_count > 0,
          render: (row) => (
            <JobChildren
              gameId={gameId}
              parent={row}
              jobTypes={types}
              internal={search.internal === true}
              onOpen={open}
            />
          ),
        }}
      />
    );

  return (
    <PageContainer
      title="生产记录"
      surface
      extra={
        <Button
          type="primary"
          onClick={() => void navigate({ to: "/games/$gameId/production/new", params: { gameId } })}
        >
          新建生产
        </Button>
      }
    >
      <Flex vertical gap="small">
        {albums.isError && <Alert type="error" showIcon title={errorTitle(albums.error)} />}
        {outputs.isError && <Alert type="error" showIcon title={errorTitle(outputs.error)} />}
        <Toolbar
          search={{
            value: search.q ?? "",
            placeholder: "搜索短码",
            onSearch: (q) => set({ q: q === "" ? undefined : q }),
          }}
          filters={
            <>
              <TargetFilter products={productList} search={search} set={set} />
              <TypeFilter jobTypes={types} search={search} set={set} />
              <StateFilter search={search} set={set} />
              <MoreFilters search={search} set={set} />
            </>
          }
          view={{ value: view, onChange: (next) => set({ view: next === "table" ? undefined : next }, false) }}
          views={
            <SavedViews
              gameId={gameId}
              page="jobs"
              schema={jobsViewSearch}
              current={jobsViewOf(search)}
              onApply={(saved) => void navigate({ search: saved })}
            />
          }
        />
        <FilterChips chips={chips} onClearAll={() => set(CLEARED)} />
        {body}
      </Flex>
      <BatchBar count={selection.keys.length} onClear={selection.clear}>
        <JobBatchActions gameId={gameId} selection={selection} jobTypes={types} />
      </BatchBar>
      <ObjectDrawer gameId={gameId} openRef={search.open} history={drawer} />
    </PageContainer>
  );
}
