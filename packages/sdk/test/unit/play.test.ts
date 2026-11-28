import { describe, expect, test } from "vitest";
import { isPlayMessage, PLAY_PROTOCOL, playMessage } from "../../src/play/index.ts";

describe("erp4.play/1", () => {
  test("messages carry the protocol marker", () => {
    expect(PLAY_PROTOCOL).toBe("erp4.play/1");
    expect(playMessage({ type: "SIZE", width: 640, height: 960 })).toEqual({
      protocol: "erp4.play/1",
      type: "SIZE",
      width: 640,
      height: 960,
    });
  });

  test("accepts every well-formed message", () => {
    for (const body of [
      { type: "READY" },
      { type: "PREVIEW_DONE" },
      { type: "SIZE", width: 1, height: 2 },
      { type: "ERROR", code: "LOAD_FAILED", message: "" },
      { type: "EVENT", name: "level_won" },
      { type: "EVENT", name: "level_won", data: { moves: 12 } },
    ] as const)
      expect(isPlayMessage(playMessage(body))).toBe(true);
  });

  test("refuses other protocols, unknown types, wrong fields and extra fields", () => {
    for (const value of [
      null,
      "READY",
      { protocol: "erp4.play/2", type: "READY" },
      { protocol: PLAY_PROTOCOL, type: "COMPLETE" },
      { protocol: PLAY_PROTOCOL, type: "READY", extra: 1 },
      { protocol: PLAY_PROTOCOL, type: "SIZE", width: 0, height: 2 },
      { protocol: PLAY_PROTOCOL, type: "SIZE", width: 1 },
      { protocol: PLAY_PROTOCOL, type: "ERROR", code: "", message: "x" },
      { protocol: PLAY_PROTOCOL, type: "EVENT", name: "" },
    ])
      expect(isPlayMessage(value)).toBe(false);
  });
});
