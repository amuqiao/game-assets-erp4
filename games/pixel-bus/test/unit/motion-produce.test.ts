import { afterEach, expect, test, vi } from "vitest";

const cli = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ execFileSync: cli }));
const argv = process.argv;

afterEach(() => {
  process.argv = argv;
  vi.restoreAllMocks();
  cli.mockReset();
  vi.resetModules();
});

test.each([
  { flags: [], parameter: "validate_only=true" },
  { flags: ["--submit", "cat-once"], parameter: "Idempotency-Key=cat-once" },
])("motion CLI uses $parameter and only forwards the planned job", async ({ flags, parameter }) => {
  const job = { type: "pixel_bus.motion_generate", params: { title: "小猫", speed: 115, template: "cat_pixel" } };
  const delivery = { version: 2, slots: [] };
  cli.mockReturnValueOnce(JSON.stringify({ output: { job, delivery } })).mockReturnValueOnce('{"ok":true}');
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  process.argv = ["node", "motion-produce.ts", "--title", "小猫", "--speed", "115", ...flags];
  await import("../../scripts/motion-produce.ts");
  expect(cli).toHaveBeenCalledTimes(2);
  expect(JSON.parse(log.mock.calls[0]?.[0])).toMatchObject({ delivery });
  const args = (name: string, option: string) => [
    "--silent",
    "erp4",
    "api",
    name,
    "--param",
    "game_id=pixel-bus",
    "--param",
    option,
    "--body",
    "-",
    "--json",
  ];
  expect(cli).toHaveBeenNthCalledWith(
    1,
    "pnpm",
    args("callTool", "tool_name=motion_plan"),
    expect.objectContaining({ input: JSON.stringify({ input: { title: "小猫", speed: 115 } }) }),
  );
  expect(cli).toHaveBeenNthCalledWith(
    2,
    "pnpm",
    args("submitJob", parameter),
    expect.objectContaining({ input: JSON.stringify(job) }),
  );
});

test("motion CLI refuses an empty submit key before running any command", async () => {
  process.argv = ["node", "motion-produce.ts", "--title", "小猫", "--submit", "  "];
  await expect(import("../../scripts/motion-produce.ts")).rejects.toThrow("usage:");
  expect(cli).not.toHaveBeenCalled();
});
