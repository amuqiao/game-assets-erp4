import { expect, test } from "vitest";
import { excerpt } from "../src/pages/audio/editor-audio.ts";

function buffer(channels: number, length: number, sampleRate: number) {
  const samples = Array.from({ length: channels }, () => new Float32Array(length));
  return { numberOfChannels: channels, length, sampleRate, getChannelData: (c: number) => samples[c] } as AudioBuffer;
}
const context = { createBuffer: buffer } as unknown as BaseAudioContext;
const range = { start: 100, end: 389, attack: 0, release: 0, repeat: false, gap: 300 };
test("audition keeps exact stereo samples and only a looping preview includes the gap", () => {
  const input = buffer(2, 48000, 48000);
  input.getChannelData(0).fill(0.5);
  input.getChannelData(1).fill(0.25);
  const dry = excerpt(context, input, range);
  expect(dry.length).toBe(289 * 48);
  expect(dry.getChannelData(1)[0]).toBe(0.25);
  const loop = excerpt(context, input, { ...range, attack: 10, release: 20, repeat: true });
  expect(loop.length).toBe(589 * 48);
  expect(loop.getChannelData(0)[0]).toBe(0);
  expect(loop.getChannelData(1)[5 * 48]).toBe(0.125);
  expect(loop.getChannelData(1)[289 * 48 - 1]).toBe(0);
  expect(
    loop
      .getChannelData(0)
      .slice(289 * 48)
      .every((x) => x === 0),
  ).toBe(true);
  expect(input.getChannelData(1)[4800]).toBe(0.25);
  expect(() => excerpt(context, input, { ...range, end: 1001 })).toThrow();
  expect(() => excerpt(context, input, { ...range, attack: 180, release: 160 })).toThrow();
});
