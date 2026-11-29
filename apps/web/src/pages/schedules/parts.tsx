// Pieces the schedules list, the schedule detail and its page share (ADR-0017 §2): how a rule reads, the condition in
// words (the grade's title from the product's ladder), the state with its pause reason, and the last ring.
import { Flex, Tooltip, Typography } from "antd";
import type { Product } from "../../api/queries/games.ts";
import { useGradeLadder } from "../../api/queries/items.ts";
import type { Schedule } from "../../api/queries/schedules.ts";
import { DictTag, StatusTag } from "../../components/status-tag.tsx";
import {
  RESERVED_GRADES,
  SCHEDULE_MARKS,
  SCHEDULE_PAUSE_REASON,
  SCHEDULE_RUN_OUTCOME,
  SCHEDULE_STATE,
} from "../../dicts/index.ts";
import { formatAbsolute, formatRelative } from "../../lib/format.ts";

/** 「一次性 · <时刻>」 or 「重复 · <cron>（<时区>）」. */
export function ruleText(rule: Schedule["rule"]): string {
  return rule.kind === "ONCE" ? `一次性 · ${formatAbsolute(rule.at)}` : `重复 · ${rule.cron}（${rule.timezone}）`;
}

/** The condition in words, or 「—」 without one. */
export function ConditionText({
  gameId,
  condition,
  products,
}: {
  readonly gameId: string;
  readonly condition: Schedule["condition"];
  readonly products: readonly Product[];
}) {
  const ladder = useGradeLadder(gameId, condition?.product_id);
  if (condition === null) return <>—</>;
  const product = products.find((p) => p.id === condition.product_id)?.title ?? condition.product_id;
  const grade =
    condition.grade === undefined
      ? null
      : (RESERVED_GRADES[condition.grade]?.title ??
        ladder.data?.grades.find((g) => g.id === condition.grade)?.title ??
        condition.grade);
  return (
    <>
      {product}
      {grade === null ? "" : ` · ${grade}`} 少于 {condition.threshold} 件时
    </>
  );
}

/** The state, with the pause reason beside a paused one (its detail on hover). */
export function ScheduleStateTag({ schedule }: { readonly schedule: Schedule }) {
  const reason = schedule.pause_reason;
  return (
    <Flex gap={4} align="center">
      <DictTag dict={SCHEDULE_STATE} value={schedule.state} />
      {reason === null ? null : (
        <Tooltip title={reason.detail}>
          <Typography.Text type="secondary">{SCHEDULE_PAUSE_REASON[reason.reason].title}</Typography.Text>
        </Tooltip>
      )}
      {schedule.health?.overdue ? (
        <StatusTag tone={SCHEDULE_MARKS.overdue.tone}>{SCHEDULE_MARKS.overdue.title}</StatusTag>
      ) : null}
    </Flex>
  );
}

/** A time relative to now, the absolute time on hover; 「—」 for none. */
export function TimeCell({ iso, now }: { readonly iso: string | null; readonly now: number }) {
  if (iso === null) return <>—</>;
  return (
    <Tooltip title={formatAbsolute(iso)}>
      <span>{formatRelative(iso, now)}</span>
    </Tooltip>
  );
}

/** The last ring's outcome and when. */
export function LastRun({ schedule, now }: { readonly schedule: Schedule; readonly now: number }) {
  const last = schedule.last_run;
  if (last === null) return <Typography.Text type="secondary">还没响过</Typography.Text>;
  return (
    <Flex gap={4} align="center">
      <DictTag dict={SCHEDULE_RUN_OUTCOME} value={last.outcome} />
      <Typography.Text type="secondary">
        <TimeCell iso={last.at} now={now} />
      </Typography.Text>
    </Flex>
  );
}
