// @vitest-environment jsdom
// The player's side of `erp4.play/1`: only well-formed messages leave, errors carry their codes.
import { isPlayMessage, PLAY_PROTOCOL } from "@erp4/sdk/play";
import { describe, expect, test } from "vitest";
import { PlayerError } from "../../../player/src/errors.ts";
import { createHost } from "../../../player/src/host.ts";

function setup() {
  const posted: { message: unknown; target: string }[] = [];
  const host = createHost({ postMessage: (message, target) => posted.push({ message, target }) });
  return { host, posted };
}

describe("host", () => {
  test("every message is a valid protocol message, posted to any origin (the sandbox origin is null)", () => {
    const { host, posted } = setup();
    host.send({ type: "READY" });
    host.send({ type: "SIZE", width: 480, height: 640 });
    host.send({ type: "EVENT", name: "level_won", data: { ticks: 12 } });
    host.send({ type: "PREVIEW_DONE" });
    expect(posted.map((p) => p.target)).toEqual(["*", "*", "*", "*"]);
    for (const { message } of posted) expect(isPlayMessage(message)).toBe(true);
    expect(posted[1]?.message).toEqual({ protocol: PLAY_PROTOCOL, type: "SIZE", width: 480, height: 640 });
  });

  test("a malformed message is refused before it leaves", () => {
    const { host, posted } = setup();
    expect(() => host.send({ type: "SIZE", width: 0, height: 640 })).toThrow(/malformed SIZE/);
    expect(() => host.send({ type: "SIZE", width: Number.NaN, height: 1 })).toThrow(/malformed SIZE/);
    expect(() => host.send({ type: "EVENT", name: "" })).toThrow(/malformed EVENT/);
    expect(() => host.send({ type: "ERROR", code: "", message: "x" })).toThrow(/malformed ERROR/);
    expect(posted).toEqual([]);
  });

  test("failures become ERROR messages: a PlayerError keeps its code, anything else is PLAYER_FAILED", () => {
    const { host, posted } = setup();
    host.fail(new PlayerError("PLAYER_LEVEL_INVALID", "关卡内容无效"));
    host.fail(new Error("boom"));
    host.fail("plain text");
    expect(posted.map((p) => p.message)).toEqual([
      { protocol: PLAY_PROTOCOL, type: "ERROR", code: "PLAYER_LEVEL_INVALID", message: "关卡内容无效" },
      { protocol: PLAY_PROTOCOL, type: "ERROR", code: "PLAYER_FAILED", message: "boom" },
      { protocol: PLAY_PROTOCOL, type: "ERROR", code: "PLAYER_FAILED", message: "plain text" },
    ]);
  });
});
