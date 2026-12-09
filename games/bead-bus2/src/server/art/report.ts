// 出画链路的报告文件（ADR-0023 §2，`ReportDocument`）：各链路自己拼报告，这里只负责编码成产出文件。
import { type ProducedFile, REPORT_MEDIA_TYPE, type ReportDocument } from "@erp4/sdk";

export const reportFile = (report: ReportDocument): ProducedFile => ({
  bytes: new TextEncoder().encode(JSON.stringify(report)),
  media_type: REPORT_MEDIA_TYPE,
});
