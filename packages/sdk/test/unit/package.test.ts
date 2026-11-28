import { expect, test } from "vitest";
import { SDK_PACKAGE } from "../../src/index.ts";

test("exposes its package name", () => {
  expect(SDK_PACKAGE).toBe("@erp4/sdk");
});

test("play entry names the protocol", async () => {
  const play = await import("@erp4/sdk/play");
  expect(play.PLAY_PROTOCOL).toBe("erp4.play");
});
