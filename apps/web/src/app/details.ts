// The detail drawer's kinds (ADR-0034 §4), wired here at the composition root: an item's detail links to the Job that
// made it and a Job's detail to its outputs and inputs, each replacing the drawer's content in place, while the pages
// that own those details never import each other (ADR-0031 §1).
import type { DetailKind } from "../components/detail-drawer.tsx";
import { ITEM_DETAIL } from "../pages/items/item-detail.tsx";
import { REPORT_DETAIL } from "../pages/items/item-report.tsx";
import { JOB_DETAIL } from "../pages/jobs/job-detail.tsx";
import { SCHEDULE_DETAIL } from "../pages/schedules/schedule-detail.tsx";

export const DETAIL_KINDS: Readonly<Record<string, DetailKind>> = {
  item: ITEM_DETAIL,
  report: REPORT_DETAIL,
  job: JOB_DETAIL,
  schedule: SCHEDULE_DETAIL,
};
