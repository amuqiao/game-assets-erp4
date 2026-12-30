// 素材包的跨条目规则（ADR-0044 §4–§5）：schema 管不到的约束，导出器与读取器用同一份。`validateEntries` 只看通过了 schema 的
// 已知条目（图片、音频），问题一次列全并定位到条目键；不用 `node:*`。
import type { AssetPackDocument, ResolvedEntry } from "./schema.ts";

export interface AssetPackProblem {
  readonly code: string;
  readonly message: string;
  /** 出问题的条目键；整包的问题没有。 */
  readonly key?: string;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** 文件路径：相对、不含 `..`、反斜杠与控制字符。 */
export function pathProblem(path: string): string | null {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what the rule refuses.
  if (/[\u0000-\u001f\u007f-\u009f\\]/u.test(path)) return "路径含反斜杠或控制字符";
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) return "路径不是相对路径";
  if (path.split("/").some((segment) => segment === "" || segment === "." || segment === ".."))
    return "路径含空段、. 或 ..";
  return null;
}

/** 键、`(target, part, variant)` 的唯一与连续、零件不带轮换、组装一致（`ASSEMBLY_MIXED`）。 */
function identityProblems(entries: readonly ResolvedEntry[]): AssetPackProblem[] {
  const problems: AssetPackProblem[] = [];
  const keys = new Map<string, string>();
  for (const entry of entries) {
    const folded = entry.key.toLowerCase();
    const first = keys.get(folded);
    if (first !== undefined)
      problems.push({
        code: "KEY_DUPLICATE",
        key: entry.key,
        message: `键「${entry.key}」与「${first}」重复（不区分大小写）`,
      });
    else keys.set(folded, entry.key);
  }
  const tuples = new Map<string, string>();
  const rotations = new Map<string, ResolvedEntry[]>();
  for (const entry of entries) {
    const tuple = JSON.stringify([entry.target, entry.part, entry.variant]);
    const first = tuples.get(tuple);
    if (first !== undefined)
      problems.push({
        code: "TUPLE_DUPLICATE",
        key: entry.key,
        message: `(target, part, variant) = ${tuple} 与「${first}」重复`,
      });
    else tuples.set(tuple, entry.key);
    if (entry.part !== null && entry.variant > 1)
      problems.push({
        code: "PART_VARIANT",
        key: entry.key,
        message: `零件「${entry.part}」的 variant 是 ${entry.variant}：1.0 里零件不能轮换`,
      });
    const rotation = JSON.stringify([entry.target, entry.part]);
    rotations.set(rotation, [...(rotations.get(rotation) ?? []), entry]);
  }
  for (const [rotation, members] of rotations) {
    const variants = [...new Set(members.map((m) => m.variant))].sort((a, b) => a - b);
    if (variants.every((v, i) => v === i + 1)) continue;
    problems.push({
      code: "VARIANT_GAP",
      key: members.map((m) => m.key).sort(compare)[0] as string,
      message: `(target, part) = ${rotation} 的 variant 是 ${variants.join("、")}，应从 1 起连续`,
    });
  }
  const assemblies = new Map<string, ResolvedEntry[]>();
  for (const entry of entries) assemblies.set(entry.target, [...(assemblies.get(entry.target) ?? []), entry]);
  for (const [target, members] of assemblies) {
    if (members.length < 2) continue;
    const groups = new Set(members.map((m) => m.group));
    if (groups.size > 1)
      for (const member of members)
        problems.push({
          code: "ASSEMBLY_MIXED",
          key: member.key,
          message: `目标「${target}」的本体与零件不是同一次生成的（group ${member.group ?? "无"}）`,
        });
  }
  return problems;
}

/** 一个条目自己的约束：路径、图片的网格与分层、九宫格、音频的循环区间、扩展命名空间。 */
function entryProblems(entry: ResolvedEntry): AssetPackProblem[] {
  const problems: AssetPackProblem[] = [];
  const add = (code: string, message: string) => problems.push({ code, key: entry.key, message });
  const path = pathProblem(entry.path);
  if (path !== null) add("PATH_INVALID", path);
  if (entry.kind === "json") return problems;
  if (entry.kind === "audio") {
    const { loop, sample_frames } = entry.audio;
    if (loop !== null && !(loop.start_sample < loop.end_sample && loop.end_sample <= sample_frames))
      add("LOOP_RANGE", `循环区间 [${loop.start_sample}, ${loop.end_sample}) 不在 0 到 ${sample_frames} 之内`);
    return problems;
  }
  const { image, grid, layers, nine_slice: slice } = entry;
  const layerCount = layers?.length ?? 1;
  if (grid.frames > grid.columns * grid.rows)
    add("GRID_MISMATCH", `帧数 ${grid.frames} 超过 ${grid.columns} 列 × ${grid.rows} 行`);
  if (image.width !== grid.columns * grid.frame_width)
    add("GRID_MISMATCH", `宽 ${image.width} 不等于 ${grid.columns} 列 × 帧宽 ${grid.frame_width}`);
  if (image.height !== grid.rows * grid.frame_height * layerCount)
    add("GRID_MISMATCH", `高 ${image.height} 不等于 ${grid.rows} 行 × 帧高 ${grid.frame_height} × ${layerCount} 层`);
  if (layers !== undefined) {
    const names = new Set(layers.map((l) => l.name));
    if (names.size !== layers.length) add("LAYER_INVALID", "层名有重复");
    const starts = layers.map((l) => l.row).sort((a, b) => a - b);
    if (!starts.every((row, i) => row === i * grid.rows))
      add(
        "LAYER_INVALID",
        `各层的起始行 ${starts.join("、")} 应是 ${grid.rows} 的 0 到 ${layerCount - 1} 倍，互不重叠`,
      );
  }
  if (
    slice !== undefined &&
    (slice.left + slice.right >= grid.frame_width || slice.top + slice.bottom >= grid.frame_height)
  )
    add("NINE_SLICE_BOUNDS", "九宫格边距放不进一帧");
  return problems;
}

/** 条目对包头声明的扩展：用到的命名空间必须列在 `extensions_used`，必需的必须是用到的。 */
export function extensionProblems(
  entries: readonly ResolvedEntry[],
  used: readonly string[],
  required: readonly string[],
): AssetPackProblem[] {
  const declared = new Set(used);
  const problems: AssetPackProblem[] = [];
  for (const entry of entries)
    for (const namespace of Object.keys(entry.extensions))
      if (!declared.has(namespace))
        problems.push({
          code: "EXTENSION_NOT_DECLARED",
          key: entry.key,
          message: `条目用了扩展「${namespace}」，包头的 extensions_used 没有列出`,
        });
  for (const namespace of required)
    if (!declared.has(namespace))
      problems.push({ code: "EXTENSION_NOT_DECLARED", message: `必需的扩展「${namespace}」不在 extensions_used 里` });
  return problems;
}

/** 已知条目的全部问题（按键、再按代码排序，同一输入同一顺序）。 */
export function validateEntries(entries: readonly ResolvedEntry[]): AssetPackProblem[] {
  return [...identityProblems(entries), ...entries.flatMap(entryProblems)].sort(
    (a, b) => compare(a.key ?? "", b.key ?? "") || compare(a.code, b.code) || compare(a.message, b.message),
  );
}

/** 无游戏合同的通用素材包不含选择表。合同包的每个角色都必须落到可读取的真实条目。 */
export function selectionProblems(
  { asset_contract, selections }: Pick<AssetPackDocument, "asset_contract" | "selections">,
  entries: readonly ResolvedEntry[],
): AssetPackProblem[] {
  if (!asset_contract && !selections) return [];
  if (!asset_contract || !selections)
    return [{ code: "SELECTION_CONTRACT_MISMATCH", message: "合同与选件表必须同时声明" }];
  const problems: AssetPackProblem[] = [];
  const positions = new Set<string>();
  const items = new Set<string>();
  const leaves = new Map(entries.map((e) => [e.key, e.item_id]));
  for (const selection of selections) {
    if (positions.has(selection.position) || (selection.item_id !== null && items.has(selection.item_id)))
      problems.push({ code: "SELECTION_DUPLICATE", message: `位置「${selection.position}」或成品被重复选择` });
    positions.add(selection.position);
    if (selection.item_id !== null) items.add(selection.item_id);
    const roles = new Set<string>();
    for (const { role, key, item_id } of selection.outputs) {
      if (roles.has(role) || leaves.get(key) !== item_id)
        problems.push({
          code: "SELECTION_OUTPUT_INVALID",
          key,
          message: `位置「${selection.position}」的角色「${role}」重复或与原件不符`,
        });
      roles.add(role);
    }
  }
  return problems;
}
