// Error codes of the albums module (ADR-0040 §1.4, §2.5, ADR-0026): problem codes of its endpoints, the reason codes
// of album `actions` (the same code serves both), and the failure codes of its allocation and export Jobs (status
// null). PRODUCT_NOT_FOUND / PRODUCT_FROZEN (items) and ITEM_CONTENT_MISSING (items) are reused, not repeated.
import { defineErrors } from "@erp4/platform";

export const ALBUMS_ERRORS = defineErrors([
  // Endpoint problems and action reasons.
  {
    code: "ALBUM_LIMIT_EXCEEDED",
    status: 422,
    title: "册位或格数超过上限",
    hint: "每本册最多 1000 个册位、5000 格",
    retryable: false,
  },
  { code: "ALBUM_SLOT_NOT_FOUND", status: 422, title: "册位不在这本册里", retryable: false },
  { code: "ALBUM_PUBLISHED", status: 409, title: "册已发布", hint: "先撤回为草稿再修改", retryable: false },
  { code: "ALBUM_NOT_PUBLISHED", status: 409, title: "册不是已发布状态", retryable: false },
  { code: "ALBUM_DELETED", status: 409, title: "册已删除", retryable: false },
  { code: "ALBUM_NOT_FULL", status: 409, title: "册还没有填满", hint: "每格都放入件后才能发布", retryable: false },
  { code: "ALBUM_HAS_NO_CELLS", status: 409, title: "册没有格", hint: "先设置册位", retryable: false },
  {
    code: "ALBUM_CELL_CONFLICT",
    status: 409,
    title: "格已变化或件不能放入",
    hint: "按 conflicts 列出的格刷新后重做",
    retryable: false,
  },
  { code: "ALLOCATOR_NOT_FOUND", status: 422, title: "分配算子不存在", retryable: false },
  { code: "ALLOCATION_PLAN_INVALID", status: 422, title: "不是这本册的分配方案", retryable: false },
  { code: "ALLOCATION_PLAN_NOT_READY", status: 409, title: "分配方案还没有算完", retryable: false },
  {
    code: "ALLOCATION_PLAN_STALE",
    status: 409,
    title: "册已变化，方案不能应用",
    hint: "重新自动分配",
    retryable: false,
  },
  {
    code: "ALBUM_MANIFEST_BOUND",
    status: 409,
    title: "册绑定了槽位清单",
    hint: "册位由清单管理，只能移除已不在清单里的册位；其余改动请改游戏仓库后重新应用清单",
    retryable: false,
  },
  {
    code: "ALBUM_MANIFEST_DIGEST_MISMATCH",
    status: 409,
    title: "册上的清单已不是你基于的那一版",
    hint: "重新读取册的 manifest.digest 作为 base_digest",
    retryable: false,
  },
  { code: "ALBUM_EXPORTER_MISMATCH", status: 409, title: "清单的导出器与册上的不同", retryable: false },
  {
    code: "ALBUM_SPEC_UNMET",
    status: 409,
    title: "有格的件不满足册位的条件",
    hint: "按 problems 列出的格换件后再发布",
    retryable: false,
  },
  {
    code: "ALBUM_ITEMS_NOT_APPROVED",
    status: 409,
    title: "册里有未采用的素材",
    hint: "按 problems 列出的格移除、换件，或在素材库采用后再发布",
    retryable: false,
  },
  {
    code: "ALBUM_DELIVERY_UNMET",
    status: 409,
    title: "有格的件交付不了",
    hint: "按 problems 列出的格看原因（属性缺失、尺寸除不尽、违反唯一或连续规则等），换件或改清单后再发布",
    retryable: false,
  },
  {
    code: "ALBUM_SLOTS_STALE",
    status: 409,
    title: "有册位已不在清单里",
    hint: "先移除这些册位，或把它们加回清单后重新应用",
    retryable: false,
  },
  { code: "EXPORTER_NOT_FOUND", status: 422, title: "导出格式不存在", retryable: false },
  {
    code: "EXPORTER_RENAME_BLOCKED",
    status: 422,
    title: "导出器改名被已发布的册挡住",
    hint: "旧格式名仍被发布记录引用：先撤回这些发布，再重新发布，改名才会生效",
    retryable: false,
  },
  // Failure codes of the allocation and export Jobs.
  {
    code: "ALLOCATION_RESULT_INVALID",
    status: null,
    title: "分配算子的输出不合格",
    hint: "算子漏了或多出格、重复用件或用了候选之外的件，需要修改游戏代码",
    retryable: false,
  },
  {
    code: "ALLOCATION_TOO_LARGE",
    status: null,
    title: "候选读取量超过上限",
    hint: "选择器数 × 每选择器件数超过 5000；减少目标格或曲线行条件",
    retryable: false,
  },
  {
    code: "ALBUM_CHANGED",
    status: 409,
    title: "册内容或发布资格已变更",
    hint: "刷新后重新审核，下载时请选择当前有效发布",
    retryable: false,
  },
  {
    code: "ALBUM_EXPORT_TOO_LARGE",
    status: null,
    title: "导出内容超过 512 MB",
    retryable: false,
  },
  {
    code: "ALBUM_EXPORT_REJECTED",
    status: null,
    title: "导出器拒绝了这本册",
    hint: "按 problems 列出的问题修改格后重新导出",
    retryable: false,
  },
]);

export type AlbumsErrorCode = (typeof ALBUMS_ERRORS)[number]["code"];
