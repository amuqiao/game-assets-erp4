// 导出器 `bead-bus2.levels`（B2-0013）：已发布册的快照 → 逐格校验并收集全部问题；全部通过才输出清单、每关的发布
// 文件（不带见证）与规则核对向量（带见证，只给引擎移植方）。纯函数、确定：同一快照两次导出字节相同（键顺序、
// 数字格式、文件顺序都固定）。P1 只做到 `@2` 原件的最小适配（★ 属性核对、内嵌画作 = 来源画作现算合并到 N）；
// 清单 `@2`、机制字段与先教后用等十项校验属 P3。在那之前，带机制的关一律报 `BEAD_BUS2_EXPORT_LEVEL_INVALID`：发布文件
// `@1` 没有机制字段，照常导出会悄悄丢掉机制。
import { createHash } from "node:crypto";
import {
  type CurveDeclaration,
  curveRowAt,
  type ExportFile,
  type ExportOutput,
  type ExportProblem,
  type ExportSnapshot,
  type ExportSnapshotItem,
  matchesRow,
  rangeMisses,
} from "@erp4/sdk";
import { type LevelFacts, levelFacts } from "../../shared/level/attributes.ts";
import { type Level, readLevelText } from "../../shared/level/format.ts";
import { PALETTE } from "../../shared/palette.ts";
import { Session } from "../../shared/play/session.ts";
import { artworkGridOf, readArtworkPng } from "../art/artwork-file.ts";
import { mergeToN } from "../art/merge.ts";
import { factMismatches } from "../level-content.ts";

export const MANIFEST_FORMAT = "bead-bus2-manifest@1";
export const PUBLISHED_LEVEL_FORMAT = "bead-bus2-published-level@1";
export const RULE_VECTOR_FORMAT = "bead-bus2-rule-vector@1";
/** 首个挑战关不早于第 9 关（D3-55 首版子集）。 */
export const FIRST_CHALLENGE_MIN = 9;
const CHALLENGE = "challenge";
const JSON_TYPE = "application/json";

const PALETTE_HEX = PALETTE.map((p) => p.hex);
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const short = (hex: string) => hex.slice(0, 16);
const number4 = (n: number) => String(n).padStart(4, "0");

/** 册里的一个关卡格（册序）。 */
interface Entry {
  readonly slot_index: number;
  readonly cell_id: string;
  readonly item: ExportSnapshotItem;
  /** 在册里关卡中的序号，从 1 起。 */
  readonly number: number;
}

/** 原件可读的一关；`artwork` 只在这一格的检查全过时给出。 */
interface Checked extends Entry {
  readonly level: Level;
  readonly artwork: ExportSnapshotItem | undefined;
  readonly published: Uint8Array;
  readonly fingerprint: string;
}

/** 发布文件：画作、各列车队与 `level_seed`；不含见证（带机制的关已在检查里拒收，机制字段随 P3 导出 `@2`）。 */
function publishedLevel(level: Level, id: number): Uint8Array {
  return encoder.encode(
    JSON.stringify({
      format: PUBLISHED_LEVEL_FORMAT,
      id,
      artwork: {
        width: level.artwork.width,
        height: level.artwork.height,
        palette: Object.fromEntries(
          Object.keys(level.artwork.palette)
            .sort()
            .map((k) => [k, level.artwork.palette[k]]),
        ),
        rows: level.artwork.rows,
      },
      columns: level.columns.map((column) => column.map((car) => ({ color: car.color, seats: car.seats }))),
      level_seed: level.levelSeed,
    }),
  );
}

/**
 * 规则核对向量：按 5 个车位沿见证逐步回放（归还即时），记录每步可点的列、各列位置 0、1 的可见车、点的列、
 * 本步的锁定（`车id@行,列`）、累计发车数、等待车与是否获胜（ERP3 `rule-vector.ts` 的字段，去掉车位号）。
 */
export function ruleVector(level: Level, id: number): Record<string, unknown> {
  const session = new Session(level);
  session.settleAll();
  const steps = level.witness.map((col, step) => {
    const dispatchable = session.dispatchableColumns();
    const front = level.columns.map((_, c) =>
      [0, 1].map((p) => {
        const car = session.columns[c]?.[p];
        if (car === undefined) return null;
        const view = session.view(car);
        return view === null ? null : { id: car, color: view.color, seats: view.seats };
      }),
    );
    const tap = session.frontCar(col);
    const before = session.locks.length;
    if (tap === null || session.tapCar(tap) !== "dispatched")
      throw new Error(`rule vector ${id}: witness step ${step} (column ${col}) was refused`);
    session.settleAll();
    return {
      dispatchable,
      front,
      tap: col,
      locks: session.locks.slice(before).map((l) => `${l.carId}@${l.r},${l.c}`),
      dispatched: session.dispatched,
      waiting: [...session.waitingCars()],
      win: session.isWin(),
    };
  });
  if (!session.isWin()) throw new Error(`rule vector ${id}: the witness does not win`);
  return {
    format: RULE_VECTOR_FORMAT,
    id,
    rules: { docks: 5, release: "IMMEDIATE" },
    witness: level.witness,
    steps,
  };
}

/** 一格关卡的第 2–5 条检查：问题加进 `problems`；原件可读时返回它（查重用），否则为 null。 */
function checkEntry(
  entry: Entry,
  snapshot: ExportSnapshot,
  curve: CurveDeclaration,
  problems: ExportProblem[],
): Checked | null {
  const at = { slot_index: entry.slot_index, cell_id: entry.cell_id };
  const label = `第 ${entry.number} 关「${entry.item.title}」`;
  const before = problems.length;
  // 2. 原件可读、见证有效。
  let text: string;
  try {
    text = decoder.decode(entry.item.content);
  } catch {
    problems.push({ ...at, code: "BEAD_BUS2_EXPORT_LEVEL_INVALID", message: `${label}：内容不是 UTF-8 文本` });
    return null;
  }
  const read = readLevelText(text, PALETTE_HEX);
  if (!read.ok) {
    for (const p of read.problems)
      problems.push({
        ...at,
        code: "BEAD_BUS2_EXPORT_LEVEL_INVALID",
        message: `${label}：${p.path === "" ? "" : `${p.path}：`}${p.message}`,
      });
    return null;
  }
  // 2'. 带机制的关要等发布文件 `@2`（P3）。
  const facts: LevelFacts = levelFacts(read.level);
  if (facts.mech_total > 0) {
    problems.push({
      ...at,
      code: "BEAD_BUS2_EXPORT_LEVEL_INVALID",
      message: `${label}：带 ${facts.mech_total} 个机制，发布文件 @1 不含机制字段，带机制的关要等导出 @2（P3）`,
    });
    return null;
  }
  // 3. 件属性与原件一致。
  for (const mismatch of factMismatches(entry.item.attributes, facts))
    problems.push({ ...at, code: "BEAD_BUS2_EXPORT_ATTRIBUTES_MISMATCH", message: `${label}：${mismatch}` });
  // 4. 第 k 个关卡属于曲线第 k 行（档位匹配、量在行区间内）；不符的各条合成一条问题。
  const row = curveRowAt(curve, entry.number - 1);
  if (row === null)
    problems.push({
      ...at,
      code: "BEAD_BUS2_EXPORT_CURVE_MISMATCH",
      message: `${label}：曲线没有第 ${entry.number} 行`,
    });
  else {
    const item = { grade: entry.item.grade, attributes: entry.item.attributes };
    const wants = "grade" in row.match ? row.match.grade : JSON.stringify(row.match.attributes);
    const misses = [
      ...(matchesRow(row, item) ? [] : [`档位为 ${entry.item.grade}，要 ${wants}`]),
      ...rangeMisses(row, item.attributes).map(
        (m) => `${m.attribute} 为 ${String(m.actual)}，要 ${m.min ?? ""}–${m.max ?? ""}`,
      ),
    ];
    if (misses.length > 0)
      problems.push({
        ...at,
        code: "BEAD_BUS2_EXPORT_CURVE_MISMATCH",
        message: `${label}：不符合曲线第 ${entry.number} 行（${row.key}）：${misses.join("；")}`,
      });
  }
  // 5. 内嵌画作与来源画作件按关卡颜色数 N 现算合并后逐格一致（R28：出关只合并、不存派生画作）。
  const source = entry.item.sources.find((s) => s.role === "artwork");
  const artwork = source === undefined ? undefined : snapshot.sources[source.item_id];
  if (artwork === undefined)
    problems.push({ ...at, code: "BEAD_BUS2_EXPORT_ARTWORK_MISMATCH", message: `${label}：没有来源画作` });
  else {
    const grid = readArtworkPng(artwork.content);
    const embedded = read.level.artwork;
    if ("problems" in grid)
      problems.push({
        ...at,
        code: "BEAD_BUS2_EXPORT_ARTWORK_MISMATCH",
        message: `${label}：来源画作「${artwork.title}」读不出：${grid.problems.join("；")}`,
      });
    else {
      const expected = artworkGridOf(mergeToN(grid.grid, facts.colors).grid);
      const same =
        expected.width === embedded.width &&
        expected.height === embedded.height &&
        expected.rows.every((r, i) => r === embedded.rows[i]) &&
        JSON.stringify(Object.entries(expected.palette).sort()) ===
          JSON.stringify(Object.entries(embedded.palette).sort());
      if (!same)
        problems.push({
          ...at,
          code: "BEAD_BUS2_EXPORT_ARTWORK_MISMATCH",
          message: `${label}：内嵌画作与来源画作「${artwork.title}」不一致`,
        });
    }
  }
  // 可读的关卡都参加查重；有问题的格不会输出（整册拒绝）。
  const published = publishedLevel(read.level, entry.number);
  return {
    ...entry,
    level: read.level,
    artwork: problems.length > before ? undefined : artwork,
    published,
    fingerprint: short(sha256(published)),
  };
}

/** 6. 同一册内不重复（按关卡内容：发布文件去掉册内序号后的指纹）。 */
function duplicates(checked: readonly Checked[], problems: ExportProblem[]): void {
  const seen = new Map<string, Checked>();
  for (const c of checked) {
    const key = sha256(publishedLevel(c.level, 0));
    const first = seen.get(key);
    if (first === undefined) seen.set(key, c);
    else
      problems.push({
        slot_index: c.slot_index,
        cell_id: c.cell_id,
        code: "BEAD_BUS2_EXPORT_DUPLICATE",
        message: `第 ${c.number} 关「${c.item.title}」与第 ${first.number} 关是同一关卡`,
      });
  }
}

/** 7. 节奏：首个挑战不早于第 9 关，挑战之后下一关不是挑战（按件的档位）。 */
function rhythm(entries: readonly Entry[], problems: ExportProblem[]): void {
  entries.forEach((e, i) => {
    if (e.item.grade !== CHALLENGE) return;
    const at = { slot_index: e.slot_index, cell_id: e.cell_id };
    if (e.number < FIRST_CHALLENGE_MIN && !entries.slice(0, i).some((p) => p.item.grade === CHALLENGE))
      problems.push({
        ...at,
        code: "BEAD_BUS2_EXPORT_RHYTHM",
        message: `第 ${e.number} 关是首个挑战关，挑战关不能早于第 ${FIRST_CHALLENGE_MIN} 关`,
      });
    if (i > 0 && entries[i - 1]?.item.grade === CHALLENGE)
      problems.push({
        ...at,
        code: "BEAD_BUS2_EXPORT_RHYTHM",
        message: `第 ${e.number} 关紧跟在挑战关后面，也是挑战关`,
      });
  });
}

const jsonFile = (name: string, value: unknown): ExportFile => ({
  name,
  bytes: encoder.encode(JSON.stringify(value)),
  media_type: JSON_TYPE,
});

/** 导出：七类校验一次列全；通过时输出 `manifest.json`、`level-NNNN.json`、`rules-NNNN.json`。 */
export function exportLevels(snapshot: ExportSnapshot, curve: CurveDeclaration): ExportOutput {
  const problems: ExportProblem[] = [];
  const entries: Entry[] = [];
  snapshot.slots.forEach((slot, slot_index) => {
    for (const cell of slot.cells) {
      // 1. 每格都是关卡件。
      if (cell.item.product !== "level") {
        problems.push({
          slot_index,
          cell_id: cell.cell_id,
          code: "BEAD_BUS2_EXPORT_NOT_LEVEL",
          message: `「${cell.item.title}」是 ${cell.item.product}，不是关卡`,
        });
        continue;
      }
      entries.push({ slot_index, cell_id: cell.cell_id, item: cell.item, number: entries.length + 1 });
    }
  });
  const checked = entries.flatMap((e) => {
    const c = checkEntry(e, snapshot, curve, problems);
    return c === null ? [] : [c];
  });
  duplicates(checked, problems);
  rhythm(entries, problems);
  if (problems.length > 0) return { problems: sortProblems(snapshot, problems) };
  const manifest = {
    format: MANIFEST_FORMAT,
    album: {
      id: snapshot.album.id,
      name: snapshot.album.name,
      revision: snapshot.album.revision,
      published_at: snapshot.album.published_at,
    },
    levels: checked.map((c) => ({
      index: c.number,
      file: `level-${number4(c.number)}.json`,
      rules: `rules-${number4(c.number)}.json`,
      item: `level:${short(c.item.sha256)}`,
      artwork: `artwork:${short((c.artwork as ExportSnapshotItem).sha256)}`,
      tier: c.item.grade,
      size: c.item.attributes.size,
      spec_key: c.item.attributes.spec_key,
      fingerprint: c.fingerprint,
    })),
  };
  return {
    files: [
      jsonFile("manifest.json", manifest),
      ...checked.flatMap((c) => [
        { name: `level-${number4(c.number)}.json`, bytes: c.published, media_type: JSON_TYPE },
        jsonFile(`rules-${number4(c.number)}.json`, ruleVector(c.level, c.number)),
      ]),
    ],
  };
}

/** 问题按册序（格在册里的先后）排，同一格内保持检查顺序（排序稳定）。 */
function sortProblems(snapshot: ExportSnapshot, problems: readonly ExportProblem[]): ExportProblem[] {
  const order = new Map(snapshot.slots.flatMap((slot) => slot.cells.map((c) => c.cell_id)).map((id, i) => [id, i]));
  const rank = (p: ExportProblem) => order.get(p.cell_id ?? "") ?? -1;
  return [...problems].sort((a, b) => rank(a) - rank(b));
}
