// 制作端的固定观测尺度，运行时适配由游戏负责。
import samples from "./samples.json";
export const { passengerAtlasSpec, passengerCoverage, artworkPitchRatio } = samples;
export function passengerSize(cell, headWidth, coverage = passengerCoverage) {
  return { width: (cell * coverage * passengerAtlasSpec.width) / headWidth, height: (cell * 12.25) / 9 };
}
