// 操作记录 (ADR-0036 §2, list template; ADR-0021): one page of the audited writes (U1), newest first, under the URL's
// filters — action and object kind as the main filters; source, time range, object id, request and Job behind 「筛选」.
// The page's tabs are the scope: 本游戏, or 平台 for writes without a game (startup tasks, platform maintenance). A row
// unfolds into its before / after (`AuditDiff`); its object filters to that object, its request to every record of the
// same request (按请求串联), its Job to what that Job wrote. 「导出」 downloads every record the filters match (U2, CSV or
// JSON); the header's line shows the game's retention, changed in a dialog (U3 / U4).
import { DownOutlined, FilterOutlined } from "@ant-design/icons";
import { getRouteApi } from "@tanstack/react-router";
import { Alert, App, Badge, Button, DatePicker, Dropdown, Empty, Flex, Input, Popover, Select, Typography } from "antd";
import dayjs from "dayjs";
import { type ReactNode, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { type AuditListQuery, type AuditRecord, exportAuditRecords, useAuditRecords } from "../../api/queries/audit.ts";
import { AuditDiff } from "../../components/audit/audit-diff.tsx";
import { type FilterChip, FilterChips } from "../../components/list/filter-chips.tsx";
import { Toolbar } from "../../components/list/toolbar.tsx";
import { type ListColumn, ListTable } from "../../components/list-table.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { DictTag } from "../../components/status-tag.tsx";
import { AUDIT_ACTION, OBJECT_KIND, REQUEST_SOURCE } from "../../dicts/index.ts";
import { downloadBlob } from "../../lib/csv.ts";
import { formatAbsolute, formatRelative, shortCode } from "../../lib/format.ts";
import { Retention } from "./retention.tsx";
import { AUDIT_ACTIONS, type AuditSearch, CLEARED, OBJECT_KINDS, PAGE_SIZE, REQUEST_SOURCES } from "./search.ts";

const route = getRouteApi("/games/$gameId/audit-records");

/** The server's filters of the URL state (U1 and U2 share them). */
export const filterQuery = (search: AuditSearch) => ({
  ...(search.scope ? { scope: search.scope } : {}),
  ...(search.kind ? { object_kind: search.kind } : {}),
  ...(search.object ? { object_id: search.object } : {}),
  ...(search.action ? { action: search.action } : {}),
  ...(search.source ? { source: search.source } : {}),
  ...(search.from ? { occurred_at_from: search.from } : {}),
  ...(search.to ? { occurred_at_to: search.to } : {}),
  ...(search.request ? { request_id: search.request } : {}),
  ...(search.job ? { job_id: search.job } : {}),
});

export const listQuery = (search: AuditSearch): AuditListQuery => ({
  ...filterQuery(search),
  sort: ["-occurred_at"],
  page: search.page ?? 1,
  page_size: PAGE_SIZE,
});

type Set = (patch: Partial<AuditSearch>) => void;

/** 「筛选」: source, time range, object id, request and Job, with the number applied. */
function MoreFilters({ search, set }: { readonly search: AuditSearch; readonly set: Set }) {
  const count = [search.source, search.from ?? search.to, search.object, search.request, search.job].filter(
    (v) => v !== undefined,
  ).length;
  const text = (label: string, value: string | undefined, apply: (next: string | undefined) => void) => (
    <Flex vertical gap={4}>
      <Typography.Text type="secondary">{label}</Typography.Text>
      <Input.Search
        aria-label={label}
        allowClear
        defaultValue={value}
        key={value ?? ""}
        onSearch={(next) => apply(next.trim() === "" ? undefined : next.trim())}
      />
    </Flex>
  );
  const content = (
    <Flex vertical gap="middle" style={{ width: 360 }}>
      <Flex vertical gap={4}>
        <Typography.Text type="secondary">来源</Typography.Text>
        <Select<AuditSearch["source"] & {}>
          aria-label="来源"
          mode="multiple"
          allowClear
          placeholder="全部来源"
          value={search.source ?? []}
          options={REQUEST_SOURCES.map((s) => ({ value: s, label: REQUEST_SOURCE[s].title }))}
          onChange={(next) => set({ source: next.length === 0 ? undefined : next })}
        />
      </Flex>
      <Flex vertical gap={4}>
        <Typography.Text type="secondary">时间</Typography.Text>
        <DatePicker.RangePicker
          aria-label="时间"
          showTime={{ format: "HH:mm" }}
          format="YYYY-MM-DD HH:mm"
          allowEmpty={[true, true]}
          // Made from the URL's instants, so a reload or a shared link shows the chosen range.
          value={
            search.from === undefined && search.to === undefined
              ? null
              : [
                  search.from === undefined ? null : dayjs(search.from),
                  search.to === undefined ? null : dayjs(search.to),
                ]
          }
          onChange={(next) =>
            set({ from: next?.[0]?.toISOString() ?? undefined, to: next?.[1]?.toISOString() ?? undefined })
          }
        />
      </Flex>
      {text("对象 id", search.object, (object) => set({ object }))}
      {text("请求 id", search.request, (request) => set({ request }))}
      {text("Job id", search.job, (job) =>
        set({ job: job !== undefined && /^[0-9a-f-]{36}$/.test(job) ? job : undefined }),
      )}
    </Flex>
  );
  return (
    <Popover trigger="click" placement="bottomLeft" content={content}>
      <Badge count={count} size="small" color="blue">
        <Button icon={<FilterOutlined />}>筛选</Button>
      </Badge>
    </Popover>
  );
}

/** One chip per applied filter. */
function chipsOf(search: AuditSearch, set: Set): FilterChip[] {
  const chips: FilterChip[] = [];
  const add = (key: string, label: string, clear: Partial<AuditSearch>) =>
    chips.push({ key, label, onClose: () => set(clear) });
  if (search.action)
    add("action", `动作：${search.action.map((a) => AUDIT_ACTION[a].title).join("、")}`, { action: undefined });
  if (search.kind)
    add("kind", `对象种类：${search.kind.map((k) => OBJECT_KIND[k].title).join("、")}`, { kind: undefined });
  if (search.object) add("object", `对象 ${shortCode(search.object)}`, { object: undefined });
  if (search.source)
    add("source", `来源：${search.source.map((s) => REQUEST_SOURCE[s].title).join("、")}`, { source: undefined });
  if (search.from || search.to)
    add(
      "time",
      `时间：${search.from ? formatAbsolute(search.from) : "不限"} 至 ${search.to ? formatAbsolute(search.to) : "不限"}`,
      { from: undefined, to: undefined },
    );
  if (search.request) add("request", `同一请求 ${shortCode(search.request)}`, { request: undefined });
  if (search.job) add("job", `Job ${shortCode(search.job)} 写入的`, { job: undefined });
  return chips;
}

/** 「导出」: every record the filters match, as CSV or JSON; the server's refusal (over the bound) shows its title. */
function ExportButton({ gameId, search, empty }: { gameId: string; search: AuditSearch; empty: boolean }) {
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const run = (format: "CSV" | "JSON") => {
    setBusy(true);
    exportAuditRecords(gameId, { ...filterQuery(search), format })
      .then(({ blob, fileName }) => downloadBlob(blob, fileName))
      .catch((error: unknown) => void message.error(errorTitle(error)))
      .finally(() => setBusy(false));
  };
  return (
    <Dropdown
      disabled={empty || busy}
      menu={{
        items: [
          { key: "CSV", label: "导出 CSV" },
          { key: "JSON", label: "导出 JSON" },
        ],
        onClick: ({ key }) => run(key as "CSV" | "JSON"),
      }}
    >
      <Button type="primary" loading={busy} disabled={empty}>
        导出 <DownOutlined />
      </Button>
    </Dropdown>
  );
}

export function AuditRecordsPage() {
  const { gameId } = route.useParams();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const records = useAuditRecords(gameId, listQuery(search));
  const set: Set = (patch) => void navigate({ search: (prev) => ({ ...prev, page: undefined, ...patch }) });
  const now = Date.now();

  const columns: ListColumn<AuditRecord>[] = [
    {
      key: "occurred_at",
      title: "时间",
      nowrap: true,
      render: (_, row) => (
        <Typography.Text title={formatAbsolute(row.occurred_at)}>
          {formatRelative(row.occurred_at, now)}
        </Typography.Text>
      ),
    },
    {
      key: "action",
      title: "动作",
      nowrap: true,
      render: (_, row) => <DictTag dict={AUDIT_ACTION} value={row.action} />,
    },
    {
      key: "object",
      title: "对象",
      render: (_, { object }) => (
        <Flex gap="small" align="center">
          <Typography.Text type="secondary" style={{ whiteSpace: "nowrap" }}>
            {OBJECT_KIND[object.kind].title}
          </Typography.Text>
          <Typography.Link title="只看这个对象的记录" onClick={() => set({ kind: [object.kind], object: object.id })}>
            {object.name}
          </Typography.Link>
        </Flex>
      ),
    },
    {
      key: "source",
      title: "来源",
      nowrap: true,
      render: (_, row) => (
        <Flex gap="small" align="center">
          <DictTag dict={REQUEST_SOURCE} value={row.source} />
          {row.job_id === null ? null : (
            <Typography.Link title="只看这个 Job 写入的记录" onClick={() => set({ job: row.job_id ?? undefined })}>
              Job {shortCode(row.job_id)}
            </Typography.Link>
          )}
        </Flex>
      ),
    },
    {
      key: "changes",
      title: "变化",
      nowrap: true,
      align: "right",
      render: (_, row) =>
        row.changes.length === 0 ? <Typography.Text type="secondary">—</Typography.Text> : `${row.changes.length} 处`,
    },
    {
      key: "request",
      title: "请求",
      nowrap: true,
      render: (_, row) => (
        <Typography.Link title="同一请求的全部记录" onClick={() => set({ request: row.request_id })}>
          同一请求 <Typography.Text code>{shortCode(row.request_id)}</Typography.Text>
        </Typography.Link>
      ),
    },
  ];
  const chips = chipsOf(search, set);

  let body: ReactNode;
  if (records.isError) body = <Alert type="error" showIcon title={errorTitle(records.error)} />;
  else if (!records.isPending && records.data.total === 0)
    body =
      chips.length > 0 ? (
        <Empty description="没有符合条件的操作记录">
          <Button onClick={() => set(CLEARED)}>清除筛选</Button>
        </Empty>
      ) : (
        <Empty description={search.scope === "PLATFORM" ? "还没有平台级的操作记录" : "还没有操作记录"} />
      );
  else
    body = (
      <ListTable<AuditRecord>
        dataSource={records.data?.items ?? []}
        total={records.data?.total ?? 0}
        loading={records.isPending}
        columns={columns}
        rowKey={(row) => row.id}
        widthKey={`${gameId}:audit-records`}
        expandable={{
          rowExpandable: (row) => row.changes.length > 0,
          render: (row) => <AuditDiff changes={row.changes} />,
        }}
        page={{
          current: search.page ?? 1,
          pageSize: PAGE_SIZE,
          onChange: (next) => void navigate({ search: (prev) => ({ ...prev, page: next }) }),
        }}
      />
    );

  return (
    <PageContainer
      surface
      title="操作记录"
      extra={<ExportButton gameId={gameId} search={search} empty={records.data?.total === 0} />}
      description={<Retention gameId={gameId} platform={search.scope === "PLATFORM"} />}
      tabs={[
        { key: "GAME", label: "本游戏" },
        { key: "PLATFORM", label: "平台" },
      ]}
      activeTab={search.scope ?? "GAME"}
      onTabChange={(key) => set({ scope: key === "PLATFORM" ? "PLATFORM" : undefined })}
    >
      <Flex vertical gap="small">
        <Toolbar
          filters={
            <>
              <Select<AuditSearch["action"] & {}>
                aria-label="动作"
                mode="multiple"
                showSearch={{ optionFilterProp: "label" }}
                allowClear
                placeholder="动作"
                style={{ minWidth: 160 }}
                maxTagCount="responsive"
                value={search.action ?? []}
                options={AUDIT_ACTIONS.map((a) => ({ value: a, label: AUDIT_ACTION[a].title }))}
                onChange={(next) => set({ action: next.length === 0 ? undefined : next })}
              />
              <Select<AuditSearch["kind"] & {}>
                aria-label="对象种类"
                mode="multiple"
                allowClear
                placeholder="对象种类"
                style={{ minWidth: 140 }}
                maxTagCount="responsive"
                value={search.kind ?? []}
                options={OBJECT_KINDS.map((k) => ({ value: k, label: OBJECT_KIND[k].title }))}
                onChange={(next) => set({ kind: next.length === 0 ? undefined : next })}
              />
              <MoreFilters search={search} set={set} />
            </>
          }
        />
        <FilterChips chips={chips} onClearAll={() => set(CLEARED)} />
        {body}
      </Flex>
    </PageContainer>
  );
}
