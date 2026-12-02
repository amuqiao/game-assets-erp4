// 出关链路重构的逐例比对（B2-0014 §1.1）：从 run-level-config.mjs 的原始行取「必须一致」各字段，按
// （数据集、画作、规格、种子）对齐两次运行，逐例逐字段比较。
//   node compare.mjs extract <runs.jsonl>            打印每例的必须一致字段（JSONL）
//   node compare.mjs diff <基线 runs.jsonl> <新 runs.jsonl>   逐例比对，打印结论；有不一致时退出码 1
import { readFileSync } from "node:fs";

const rows = (path) =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line));

const caseKey = (row) => `${row.dataset}/${row.artwork}/${row.spec}/${row.seed}`;

/** 必须一致的字段：content sha256、picked、精测 L1 / L2 胜局、hit、快测与加测胜局、retractions、startEnds、dock_proof。 */
export function mustMatch(row) {
  const build = (child) => ({
    call_key: child.call_key,
    status: child.status ?? child.state,
    quick: child.quick?.wins ?? null,
    quick_games: child.quick?.games ?? null,
    extra: child.extra?.wins ?? null,
    extra_games: child.extra?.games ?? null,
    retractions: child.retractions ?? null,
    start_ends: child.start_ends ?? null,
  });
  const measure = (child) => ({
    call_key: child.call_key,
    status: child.status ?? child.state,
    l1: child.l1?.wins ?? null,
    l2: child.formal_l2?.wins ?? null,
    games: child.formal_l2?.games ?? null,
    dock_proof: child.dock_proof ?? null,
  });
  return {
    case: caseKey(row),
    state: row.state,
    failure: row.failure?.code ?? null,
    items: row.output.map((item) => ({
      picked: item.picked,
      content_sha256: item.content_sha256,
      hit: item.attributes.spec_hit,
    })),
    builds: row.children.filter((c) => c.type === "bead_bus2.level_build").map(build),
    measures: row.children.filter((c) => c.type === "bead_bus2.level_measure").map(measure),
  };
}

function diff(left, right, path = "") {
  if (JSON.stringify(left) === JSON.stringify(right)) return [];
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object")
    return [`${path}: ${JSON.stringify(left)} → ${JSON.stringify(right)}`];
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])];
  return keys.flatMap((key) => diff(left[key], right[key], path === "" ? key : `${path}.${key}`));
}

const [command, a, b] = process.argv.slice(2);
if (command === "extract") {
  for (const row of rows(a)) console.log(JSON.stringify(mustMatch(row)));
} else if (command === "diff") {
  const base = new Map(rows(a).map((row) => [caseKey(row), mustMatch(row)]));
  const next = new Map(rows(b).map((row) => [caseKey(row), mustMatch(row)]));
  let differing = 0;
  for (const key of [...new Set([...base.keys(), ...next.keys()])].sort()) {
    const changes = diff(base.get(key) ?? null, next.get(key) ?? null);
    if (changes.length === 0) console.log(`same      ${key}`);
    else {
      differing++;
      console.log(`DIFFERENT ${key}\n  ${changes.join("\n  ")}`);
    }
  }
  console.log(`${base.size} baseline cases, ${next.size} new cases, ${differing} differing`);
  process.exit(differing === 0 ? 0 : 1);
} else {
  console.error("usage: node compare.mjs extract <runs.jsonl> | diff <baseline> <new>");
  process.exit(2);
}
