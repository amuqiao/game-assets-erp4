// 在仓库根目录调用已有 CLI。默认仅计划和预检，真正提交必须显式提供幂等键。
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { GAME_ID } from "../src/shared/game.ts";

const { values } = parseArgs({
  options: {
    title: { type: "string" },
    template: { type: "string" },
    ink: { type: "string" },
    stroke: { type: "string" },
    speed: { type: "string" },
    amplitude: { type: "string" },
    source: { type: "string" },
    submit: { type: "string" },
  },
});
const { source, submit, speed, stroke, amplitude, ...fields } = values;
if (!fields.title || submit?.trim() === "")
  throw new Error(
    "usage: motion-produce.ts --title <name> [--template <id>] [--ink #rrggbb] [--stroke N] [--speed N] [--amplitude N] [--source <id>] [--submit <idempotency-key>]",
  );
function numberArg(value?: string) {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value)) throw new Error("Expected an integer percentage");
  return Number(value);
}
function api(operation: string, param: string, body: unknown) {
  return JSON.parse(
    execFileSync(
      "pnpm",
      [
        "--silent",
        "erp4",
        "api",
        operation,
        "--param",
        `game_id=${GAME_ID}`,
        "--param",
        param,
        "--body",
        "-",
        "--json",
      ],
      { input: JSON.stringify(body), encoding: "utf8", stdio: ["pipe", "pipe", "inherit"] },
    ),
  );
}

const input = {
  ...fields,
  derived_from_motion: source,
  stroke: numberArg(stroke),
  speed: numberArg(speed),
  amplitude: numberArg(amplitude),
};
const { job, delivery } = api("callTool", "tool_name=motion_plan", { input }).output;
const result = api("submitJob", submit === undefined ? "validate_only=true" : `Idempotency-Key=${submit}`, job);
console.log(JSON.stringify(submit === undefined ? { job, delivery, validation: result } : { delivery, result }));
