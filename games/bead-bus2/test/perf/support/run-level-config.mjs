// 出关配置基准。使用真实根 Job 和叶子算法，在进程内串行执行，无数据库与供应商调用。
// node games/bead-bus2/test/perf/support/run-level-config.mjs --help
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { createFakeContext } from "@erp4/sdk/testing";
import { levelBuild, levelMeasure } from "../../../module.ts";
import { specPreset } from "../../../src/shared/index.ts";
import { computeInProcess, runMake } from "../../unit/support/make.ts";

const gameRoot = fileURLToPath(new URL("../../../", import.meta.url));
const assets = resolve(gameRoot, "docs/research/assets/prompt-tuning");
const datasets = ["devset", "testset-v3"];
const specifications = ["easy", "regular", "hard"];
const hash = (value) => createHash("sha256").update(value).digest("hex");
const round = (value) => Math.round(value * 1000) / 1000;

function sourceHash() {
  const paths = ["module.ts", "test/unit/support/make.ts"];
  for (const folder of ["src/server", "src/shared"]) {
    const files = readdirSync(resolve(gameRoot, folder), { recursive: true });
    paths.push(...files.filter((name) => name.endsWith(".ts")).map((name) => `${folder}/${name}`));
  }
  const digest = createHash("sha256");
  for (const path of paths.sort()) {
    digest.update(path);
    digest.update("\x00");
    digest.update(hash(readFileSync(resolve(gameRoot, path))));
  }
  return digest.digest("hex");
}

/**
 * Runs a child Job with its real executor and task function, like the unit-test child player, and keeps the build's
 * start ends (why each start stopped), which the Job result does not carry.
 */
function childRunner() {
  return async (child) => {
    const job = child.type === "bead_bus2.level_build" ? levelBuild : levelMeasure;
    const params = job.params.parse(child.params);
    let startEnds = null;
    const compute = async (task, input) => {
      const output = await computeInProcess(task, input);
      if (child.type === "bead_bus2.level_build") startEnds = output.startEnds ?? null;
      return output;
    };
    const result = job.result.parse(await job.execute(createFakeContext({ params, compute }), params));
    return { outcome: { state: "SUCCEEDED", job_id: `job-${child.callKey}`, result }, startEnds };
  };
}

function object(value, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${label} must be an object`);
  return value;
}

function keys(value, allowed, label) {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`${label}: unknown key ${key}`);
}

function strings(value, label) {
  if (!Array.isArray(value) || value.length === 0 || value.some((entry) => typeof entry !== "string" || entry === ""))
    throw new Error(`${label} must be a nonempty string array`);
  return value;
}

function parse(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--help") {
      console.log(`Usage: node run-level-config.mjs --manifest experiment.json
   or: node run-level-config.mjs --dataset devset --seeds 1,2 --specs easy,regular,hard
       [--artwork 灯塔] [--profile baseline] [--params '{"candidates":4,"count":2}']
       [--layout peel_cluster] [--limit 1]

Manifest example:
{"dataset":"devset","seeds":[1,2],"specs":["easy","regular","hard"],
 "artworks":["s24x28_"],"profiles":[{"name":"baseline","params":{}},
 {"name":"short-search","params":{"search":{"evaluations":60}}}]}

Each manifest selects exactly one dataset. Artwork filters are filename substrings.
Profiles may additionally set layout to an existing layout strategy.
stdout emits one JSONL row per case. stderr reports progress. Jobs run serially
in process, so elapsed_ms measures algorithm time without production queue delay.
Failed cases are recorded and the remaining cases continue.`);
      process.exit(0);
    }
    if (
      ![
        "--manifest",
        "--dataset",
        "--seeds",
        "--specs",
        "--artwork",
        "--profile",
        "--params",
        "--layout",
        "--limit",
      ].includes(flag)
    )
      throw new Error(`Unknown option ${flag}`);
    if (args[flag] !== undefined) throw new Error(`Repeated option ${flag}`);
    const value = argv[++i];
    if (value === undefined || value.startsWith("--")) throw new Error(`${flag} needs a value`);
    args[flag] = value;
  }
  if (args["--manifest"] !== undefined && Object.keys(args).some((key) => key !== "--manifest" && key !== "--limit"))
    throw new Error("--manifest can only be combined with --limit");
  const manifest =
    args["--manifest"] === undefined
      ? {
          dataset: args["--dataset"] ?? "devset",
          seeds: (args["--seeds"] ?? "1").split(",").map(Number),
          specs: (args["--specs"] ?? "regular").split(","),
          ...(args["--artwork"] === undefined ? {} : { artworks: [args["--artwork"]] }),
          profiles: [
            {
              name: args["--profile"] ?? "baseline",
              params: JSON.parse(args["--params"] ?? "{}"),
              ...(args["--layout"] === undefined ? {} : { layout: args["--layout"] }),
            },
          ],
        }
      : JSON.parse(readFileSync(resolve(args["--manifest"]), "utf8"));
  object(manifest, "manifest");
  keys(manifest, ["dataset", "seeds", "specs", "artworks", "profiles"], "manifest");
  if (!datasets.includes(manifest.dataset)) throw new Error(`dataset must be one of ${datasets.join(", ")}`);
  if (
    !Array.isArray(manifest.seeds) ||
    manifest.seeds.length === 0 ||
    manifest.seeds.some((seed) => !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)
  )
    throw new Error("seeds must be a nonempty array of uint32 integers");
  strings(manifest.specs, "specs");
  if (manifest.specs.some((spec) => !specifications.includes(spec)))
    throw new Error(`specs must be from ${specifications.join(", ")}`);
  if (manifest.artworks !== undefined) strings(manifest.artworks, "artworks");
  if (!Array.isArray(manifest.profiles) || manifest.profiles.length === 0)
    throw new Error("profiles must be a nonempty array");
  const names = new Set();
  for (const profile of manifest.profiles) {
    object(profile, "profile");
    keys(profile, ["name", "params", "layout"], "profile");
    if (typeof profile.name !== "string" || profile.name === "" || names.has(profile.name))
      throw new Error("profile names must be nonempty and unique");
    names.add(profile.name);
    object(profile.params, "profile.params");
    keys(profile.params, ["candidates", "count", "player", "sampling", "search", "on_unreachable"], "profile.params");
    if (profile.layout !== undefined && typeof profile.layout !== "string")
      throw new Error("profile.layout must be a string");
  }
  const limit = args["--limit"] === undefined ? Infinity : Number(args["--limit"]);
  if (limit !== Infinity && (!Number.isSafeInteger(limit) || limit < 1))
    throw new Error("--limit must be a positive integer");
  return { manifest, limit };
}

function levelSpec(name, layout) {
  if (layout === undefined) return name;
  const preset = specPreset(name);
  return { ...preset, structure: { ...preset.structure, layout } };
}

async function runCase(dataset, artwork, profile, specification, seed, sourceSha) {
  const match = /^(s\d+x\d+)_(.+)\.png$/.exec(artwork);
  const params = { ...profile.params, spec: levelSpec(specification, profile.layout), seed };
  const bytes = readFileSync(resolve(assets, dataset, artwork));
  const artworkSha = hash(bytes);
  const identity = {
    dataset,
    artwork,
    artwork_sha256: artworkSha,
    source_sha256: sourceSha,
    profile: profile.name,
    spec: specification,
    seed,
    params,
  };
  const base = {
    ...identity,
    case_id: hash(JSON.stringify(identity)),
    size: match[1],
    title: match[2],
    execution: "in_process_serial",
  };
  const input = {
    item_id: `benchmark-${artworkSha.slice(0, 16)}`,
    product: "artwork",
    attributes: { title: match[2] },
    content: new Uint8Array(bytes),
    media_type: "image/png",
  };
  const children = [];
  const play = childRunner();
  const started = performance.now();
  const cpuStarted = process.cpuUsage();
  let submitted = [];
  let output;
  let failure;
  try {
    const run = await runMake(params, input, {
      onSubmitted: (value) => {
        submitted = value;
      },
      children: async (child) => {
        const childStarted = performance.now();
        const childCpuStarted = process.cpuUsage();
        try {
          const { outcome: result, startEnds } = await play(child);
          const childCpu = process.cpuUsage(childCpuStarted);
          const record = {
            call_key: child.callKey,
            type: child.type,
            elapsed_ms: round(performance.now() - childStarted),
            cpu_ms: round((childCpu.user + childCpu.system) / 1000),
            state: result.state,
          };
          if (result.state === "SUCCEEDED") {
            const value = result.result;
            if (child.type === "bead_bus2.level_build")
              Object.assign(record, {
                status: value.status,
                evaluations: value.evaluations,
                starts: value.starts ?? 0,
                reached: value.reached ?? false,
                quick: value.quick ?? null,
                extra: value.extra ?? null,
                extra_tests: value.extra_tests ?? 0,
                accepted_operations: (value.trace ?? []).reduce((counts, step) => {
                  counts[step.op] = (counts[step.op] ?? 0) + 1;
                  return counts;
                }, {}),
                retractions: value.retractions ?? null,
                start_ends: startEnds,
                violations: value.violations ?? [],
                cache: value.cache ?? null,
                limits: child.params.limits,
                player: child.params.player,
              });
            else
              Object.assign(record, {
                status: value.status,
                formal_l2: value.readings?.l2 ?? null,
                l1: value.readings?.l1 ?? null,
                experiment: value.experiment ?? null,
                exact: value.exact,
                dock_pressure: value.readings?.dock_pressure ?? null,
                dock_proof: value.dock_proof ?? null,
                blind_steps: value.readings?.blind_steps ?? null,
                config: { official: child.params.official, experiment: child.params.experiment ?? null },
              });
          }
          children.push(record);
          return result;
        } catch (error) {
          const childCpu = process.cpuUsage(childCpuStarted);
          children.push({
            call_key: child.callKey,
            type: child.type,
            elapsed_ms: round(performance.now() - childStarted),
            cpu_ms: round((childCpu.user + childCpu.system) / 1000),
            state: "THREW",
            code: error.code ?? error.name,
            detail: error.detail ?? error.message,
          });
          throw error;
        }
      },
    });
    output = run.output.items.map((item) => ({
      picked: Number(String(item.attributes.title).split("#").at(-1)),
      attributes: item.attributes,
      content_sha256: hash(item.content.bytes),
      report_sha256: item.report === undefined ? null : hash(item.report.bytes),
    }));
  } catch (error) {
    failure = { code: error.code ?? error.name, detail: error.detail ?? error.message };
  }
  const cpu = process.cpuUsage(cpuStarted);
  const builds = children.filter((child) => child.type === "bead_bus2.level_build");
  const measures = children.filter((child) => child.type === "bead_bus2.level_measure");
  const selected = output?.length ?? 0;
  const requested = params.count ?? 1;
  const hit = output?.filter((item) => item.attributes.spec_hit === true).length ?? 0;
  return {
    ...base,
    state: failure === undefined ? "SUCCEEDED" : "FAILED",
    elapsed_ms: round(performance.now() - started),
    cpu_ms: round((cpu.user + cpu.system) / 1000),
    requested,
    selected,
    hit,
    fully_hit: selected === requested && hit === requested,
    submitted_children: submitted.length,
    build_children: builds.length,
    measure_children: measures.length,
    evaluations: builds.reduce((sum, child) => sum + (child.evaluations ?? 0), 0),
    build_ms: round(builds.reduce((sum, child) => sum + child.elapsed_ms, 0)),
    measure_ms: round(measures.reduce((sum, child) => sum + child.elapsed_ms, 0)),
    build_cpu_ms: round(builds.reduce((sum, child) => sum + child.cpu_ms, 0)),
    measure_cpu_ms: round(measures.reduce((sum, child) => sum + child.cpu_ms, 0)),
    output: output ?? [],
    failure: failure ?? null,
    children,
  };
}

async function main() {
  const { manifest, limit } = parse(process.argv.slice(2));
  const artworks = readdirSync(resolve(assets, manifest.dataset))
    .filter((name) => /^s\d+x\d+_.+\.png$/.test(name))
    .filter((name) => manifest.artworks === undefined || manifest.artworks.some((filter) => name.includes(filter)))
    .sort();
  if (artworks.length === 0) throw new Error("No artwork matches the requested dataset and filters");
  const sourceSha = sourceHash();
  let index = 0;
  const total = Math.min(
    limit,
    artworks.length * manifest.specs.length * manifest.seeds.length * manifest.profiles.length,
  );
  for (const artwork of artworks) {
    for (const spec of manifest.specs) {
      for (const seed of manifest.seeds) {
        for (const profile of manifest.profiles) {
          if (index >= limit) return;
          console.error(
            `[${++index}/${total}] ${manifest.dataset}/${artwork} ${spec} seed=${seed} profile=${profile.name}`,
          );
          console.log(JSON.stringify(await runCase(manifest.dataset, artwork, profile, spec, seed, sourceSha)));
        }
      }
    }
  }
}

await main();
