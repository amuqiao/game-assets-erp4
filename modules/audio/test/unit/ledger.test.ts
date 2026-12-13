// The buy-once ledger's step-1 decision (ADR-0042 §7, ADR-0019 §3) as a matrix: every state × the call in this process's in-flight
// table or not × sent by this process or another one (and, for SENDING, the receipt recorded or not), plus the breaker
// predicate (§4).
import { describe, expect, test } from "vitest";
import { CALL_STATES, type CallFacts, type CallState, decide, halts, type Verdict } from "../../domain/ledger.ts";

const ME = "00000000-0000-4000-8000-0000000000aa";
const OTHER = "00000000-0000-4000-8000-0000000000bb";
const HASH = "a".repeat(64);

type Sender = "this" | "other";
type Flight = "in flight" | "not in flight";

/** The row as each state leaves it: no sender before SENDING, a hash once received. */
function row(state: CallState, sender: Sender, hashed: boolean, audioKey = "evidence/g/e"): CallFacts {
  return {
    state,
    sender_boot_id: state === "OPENED" ? null : sender === "this" ? ME : OTHER,
    sha256: hashed ? HASH : null,
    audio_key: hashed ? audioKey : null,
  };
}

const here = (flight: Flight, attempt = 2, flightAttempt = 2) => ({
  bootId: ME,
  attempt,
  inFlightAttempt: flight === "in flight" ? flightAttempt : null,
});

/** The expected verdict of every state outside SENDING, whatever the process and the table say. */
const SETTLED: Record<Exclude<CallState, "SENDING">, Verdict["kind"]> = {
  OPENED: "SEND",
  REJECTED: "SEND",
  RECEIVED: "DELIVER",
  RECORDED: "DELIVER",
  UNKNOWN: "COST_UNKNOWN",
};

describe("states other than SENDING ignore the in-flight table and the sender", () => {
  const cases = CALL_STATES.filter((s): s is Exclude<CallState, "SENDING"> => s !== "SENDING").flatMap((state) =>
    (["in flight", "not in flight"] as const).flatMap((flight) =>
      (["this", "other"] as const).map((sender) => [state, flight, sender] as const),
    ),
  );
  test.each(cases)("%s, %s, sent by %s process", (state, flight, sender) => {
    const hashed = state === "RECEIVED" || state === "RECORDED";
    expect(decide(row(state, sender, hashed), here(flight)).kind).toBe(SETTLED[state]);
  });
});

describe("SENDING", () => {
  // [in flight?, sender, receipt recorded?, expected]
  const matrix: [Flight, Sender, boolean, Verdict["kind"]][] = [
    ["in flight", "this", false, "AWAIT"],
    ["in flight", "this", true, "AWAIT"],
    // The table is this process's: a row another process sent is never "ours", whatever the table says.
    ["in flight", "other", false, "MARK_UNKNOWN"],
    ["in flight", "other", true, "ADOPT"],
    // Not in the table: the sender is gone (this process's send ended without moving the row, or another process).
    ["not in flight", "this", false, "MARK_UNKNOWN"],
    ["not in flight", "this", true, "ADOPT"],
    ["not in flight", "other", false, "MARK_UNKNOWN"],
    ["not in flight", "other", true, "ADOPT"],
  ];
  test.each(matrix)("%s, sent by %s process, receipt recorded %s → %s", (flight, sender, hashed, expected) => {
    expect(decide(row("SENDING", sender, hashed), here(flight)).kind).toBe(expected);
  });

  test("in flight in this process for another attempt → AUDIO_IN_FLIGHT", () => {
    expect(decide(row("SENDING", "this", false), here("in flight", 3, 2)).kind).toBe("IN_FLIGHT");
  });

  test("a recorded receipt without audio cannot be taken over → no output", () => {
    const noAudio = { ...row("SENDING", "other", true), audio_key: null };
    expect(decide(noAudio, here("not in flight")).kind).toBe("NO_OUTPUT");
  });
});

test("no row yet → send", () => {
  expect(decide(null, here("not in flight")).kind).toBe("SEND");
});

describe("the breaker (ADR-0019 §4)", () => {
  test.each([
    ["UNKNOWN", OTHER, null, true],
    ["UNKNOWN", ME, HASH, true],
    ["SENDING", OTHER, null, true],
    // This process's in-flight sibling, a hashed row (AUDIO_LOST included): spending known or still in flight here.
    ["SENDING", ME, null, false],
    ["SENDING", OTHER, HASH, false],
    ["RECEIVED", OTHER, HASH, false],
    ["REJECTED", OTHER, null, false],
    ["OPENED", null, null, false],
  ] as const)("%s sent by %s, hash %s → halts %s", (state, sender, sha256, expected) => {
    expect(halts({ state, sender_boot_id: sender, sha256 }, ME)).toBe(expected);
  });
});
