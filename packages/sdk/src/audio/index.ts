// @erp4/sdk/audio（ADR-0042 §7、§8）：音频工序与量法——解码、重采样、规整、截取、循环、本地合成、读数与 WAV 读写。
// 纯 TS（解码器是内联 WASM），确定性；游戏的生产 Job 与 `erp4 audio` 用同一套实现。
export * from "./conform.ts";
export * from "./decode.ts";
export * from "./edit.ts";
export * from "./header.ts";
export * from "./loudness.ts";
export * from "./measure.ts";
export * from "./pcm.ts";
export * from "./resample.ts";
export * from "./spectrum.ts";
export * from "./synth.ts";
export * from "./wav.ts";
