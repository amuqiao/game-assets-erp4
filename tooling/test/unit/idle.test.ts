// 开跑前的负载守卫（tooling/idle.ts）：注入负载序列与时钟，不按真实时间等。
import { expect, test } from "vitest";
import { type IdleProbe, waitForIdle } from "../../idle.ts";

function probe(loads: readonly number[]) {
  let clock = 0;
  let index = 0;
  const lines: string[] = [];
  const fake: IdleProbe = {
    load: () => loads[Math.min(index++, loads.length - 1)] as number,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    log: (line) => lines.push(line),
  };
  return { fake, lines };
}

const guard = { label: "verify:full", maxLoad: 4, maxWaitMs: 30_000 };

test("an idle machine starts at once", async () => {
  const { fake, lines } = probe([2.5]);
  expect(await waitForIdle(guard, fake)).toBe(true);
  expect(lines).toEqual([]);
});

test("a busy machine is waited for until its load falls to the limit", async () => {
  const { fake, lines } = probe([9, 6, 4]);
  expect(await waitForIdle(guard, fake)).toBe(true);
  expect(lines).toHaveLength(2);
  expect(lines[0]).toMatch(/^verify:full: waiting for idle machine, 1-minute load 9\.00 > 4$/);
});

test("still busy after the longest wait fails, naming the load", async () => {
  const { fake, lines } = probe([12]);
  expect(await waitForIdle(guard, fake)).toBe(false);
  expect(lines.at(-1)).toMatch(/not idle, 1-minute load 12\.00 > 4 after 30 s$/);
});
