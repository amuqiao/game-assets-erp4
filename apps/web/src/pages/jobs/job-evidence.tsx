// A Job's candidate images (ADR-0036 §2 Job 详情, ADR-0019 §5): for a Job that buys images — `images.generate` itself or
// a type whose call closure reaches it — the live evidence of its tree (M1: the root's whole tree, else this Job and
// its descendants), as images (M2), polled while the Job runs. 「用它重选」 opens 新建生产 with the evidence in the
// evidence parameter of a type that takes one (`x-ref IMAGE_EVIDENCE` in its schema, read by `evidenceParam`; no game is
// named here), of the product the tree makes; several such types are offered in a menu.
import { DownOutlined } from "@ant-design/icons";
import type { RJSFSchema } from "@rjsf/utils";
import { useNavigate } from "@tanstack/react-router";
import { Alert, Button, Dropdown, Empty, Flex, Image, Skeleton, Typography, theme } from "antd";
import { errorTitle } from "../../api/client.ts";
import type { JobType } from "../../api/queries/games.ts";
import { useEvidence } from "../../api/queries/images.ts";
import { isUnfinished, JOB_POLL_MS, type Job, useJobs } from "../../api/queries/jobs.ts";
import { evidenceParam } from "../../components/params-form/params-form.tsx";
import { formatAbsolute, shortCode } from "../../lib/format.ts";
import { evidenceContentUrl } from "../../lib/urls.ts";

/** The platform's image Job type (ADR-0019 §1). */
export const IMAGE_JOB_TYPE = "images.generate";

/** Whether `type` is the image type or reaches it through its child types. */
export function buysImages(type: string, all: readonly JobType[], seen: ReadonlySet<string> = new Set()): boolean {
  if (type === IMAGE_JOB_TYPE) return true;
  if (seen.has(type)) return false;
  const children = all.find((entry) => entry.type === type)?.child_types ?? [];
  return children.some((child) => buysImages(child, all, new Set([...seen, type])));
}

/** The product a type makes, itself or through a child type. */
const productOf = (type: string, all: readonly JobType[]): string | null => {
  const entry = all.find((t) => t.type === type);
  return entry?.product_id ?? entry?.child_types.map((c) => productOf(c, all)).find((p) => p !== null) ?? null;
};

/** The types that pick evidence again for `product`: submittable here and taking an evidence parameter. */
export function reselectTypes(all: readonly JobType[], product: string | null): JobType[] {
  return all.filter(
    (t) =>
      t.visibility === "PUBLIC" &&
      t.kind !== "OBJECT_ACTION" &&
      (product === null || t.product_id === product) &&
      evidenceParam(t.params_schema as RJSFSchema, "") !== null,
  );
}

/** The ids of `job` and every Job below it among `tree` (the root's whole tree). */
export const subtreeOf = (job: Job, tree: readonly Job[]): string[] => {
  const ids = [job.id];
  for (let i = 0; i < ids.length; i++) for (const t of tree) if (t.parent_job_id === ids[i]) ids.push(t.id);
  return ids;
};

export function JobEvidence({
  gameId,
  job,
  all,
}: {
  readonly gameId: string;
  readonly job: Job;
  readonly all: readonly JobType[];
}) {
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const isRoot = job.parent_job_id === null;
  // The same query as the Job's tree (`JobTree`), so it is read once.
  const tree = useJobs(
    gameId,
    { root_job_id: job.root_job_id, visibility: ["PUBLIC", "INTERNAL"], sort: ["created_at"], page_size: 200 },
    !isRoot,
  );
  const scope = isRoot ? { root_job_id: job.id } : tree.data ? { job_id: subtreeOf(job, tree.data.items) } : undefined;
  const evidence = useEvidence(
    gameId,
    { ...scope, page_size: 200 },
    scope !== undefined,
    isUnfinished(job) ? JOB_POLL_MS : false,
  );
  const root = isRoot ? job : tree.data?.items.find((t) => t.id === job.root_job_id);
  const types = root === undefined ? [] : reselectTypes(all, productOf(root.type, all));
  const single = types.length === 1 ? types[0] : undefined;
  const reselect = (type: string, evidenceId: string) =>
    void navigate({ to: "/games/$gameId/production/new", params: { gameId }, search: { type, evidence: evidenceId } });

  const failed = tree.error ?? evidence.error;
  if (failed) return <Alert type="error" showIcon title={errorTitle(failed)} />;
  if (evidence.data === undefined) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (evidence.data.items.length === 0)
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="这棵 Job 树还没有未过期的候选图" />;
  return (
    <Flex vertical gap="small">
      <Typography.Text type="secondary">候选图证据按保留设置清理；凭证据重选不再花钱。</Typography.Text>
      <Flex gap="middle" wrap role="list" aria-label="候选图">
        {evidence.data.items.map((e) => (
          <Flex
            key={e.id}
            vertical
            gap={4}
            role="listitem"
            aria-label={`证据 ${shortCode(e.id)}`}
            style={{ width: 120 }}
          >
            <Image
              src={evidenceContentUrl(gameId, e.id)}
              alt={`证据 ${shortCode(e.id)}`}
              width={120}
              height={120}
              style={{ objectFit: "cover", borderRadius: token.borderRadiusSM }}
            />
            <Typography.Text
              type="secondary"
              style={{ fontSize: token.fontSizeSM }}
              title={formatAbsolute(e.created_at)}
            >
              Job {shortCode(e.job_id)}
            </Typography.Text>
            {types.length === 0 ? null : single ? (
              <Button size="small" onClick={() => reselect(single.type, e.id)}>
                用它重选
              </Button>
            ) : (
              <Dropdown
                menu={{
                  items: types.map((t) => ({ key: t.type, label: t.title })),
                  onClick: ({ key }) => reselect(key, e.id),
                }}
              >
                <Button size="small">
                  用它重选 <DownOutlined />
                </Button>
              </Dropdown>
            )}
          </Flex>
        ))}
      </Flex>
    </Flex>
  );
}
