// 发声（B2-0018 §5 的 WebAudio 约定）：把 cue 路由成音效槽调用，经发声管理决定响不响，再合成播放。
// - 试玩器在不透明源的 iframe 里运行：`AudioContext` 在第一次 pointerdown 时才创建或 `resume()`，之前的 cue 不发声；
// - 页面隐藏时 `suspend()`，回到前台再 `resume()`；
// - 限流与抢占按墙钟（`nowMs`），×2 不改变声音的疏密。
// 为什么不走 Phaser 的音频：Phaser 的 WebAudioSoundManager 面向加载好的素材（Sound 对象），占位音是现场合成的振荡器，
// 用不上它；而且试玩器 1 与预览的 `audio: { noAudio: true }` 不用改，试玩器 1 的行为不受影响。
import { type Cue, Mulberry32, type SfxId, type SfxParams } from "../../../src/shared/index.ts";
import { type SfxCall, SfxRouter } from "../learn/sfx-slots.ts";
import { durationMs, noiseBuffer, type SynthVoice, synthesize, type Timbre } from "./synth.ts";
import { type Voice, VoiceManager } from "./voices.ts";

/** 可替换的外部能力（测试注入假的）。 */
export interface AudioPorts {
  createContext(): AudioContext;
  nowMs(): number;
  /** 这一声的时长（ms），持续音为 null。 */
  durationMs(call: SfxCall): number | null;
  synth(ctx: AudioContext, out: AudioNode, call: SfxCall, gain: number): SynthVoice;
}

const dbToGain = (db: number): number => 10 ** (db / 20);

export class SfxPlayer {
  private readonly params: Readonly<Record<SfxId, SfxParams>>;
  private readonly ports: AudioPorts;
  private readonly manager: VoiceManager;
  private readonly router = new SfxRouter();
  private readonly live = new Map<Voice, SynthVoice>();
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private hidden = false;

  constructor(params: Readonly<Record<SfxId, SfxParams>>, ports: AudioPorts) {
    this.params = params;
    this.ports = ports;
    this.manager = new VoiceManager(params);
  }

  /** 第一次 pointerdown（手势）：创建上下文，之后的 pointerdown 在被系统挂起时恢复它。 */
  unlock(): void {
    if (this.ctx === null) {
      this.ctx = this.ports.createContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.8;
      this.master.connect(this.ctx.destination);
    }
    if (!this.hidden) void this.ctx.resume();
  }

  /** 页面可见性变化：隐藏时挂起并停掉全部声音，回来时恢复。 */
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    if (hidden) this.stopAll();
    if (this.ctx === null) return;
    if (hidden) void this.ctx.suspend();
    else void this.ctx.resume();
  }

  /** 本步的 cue → 声音。没解锁（还没有过手势）、页面隐藏时只更新路由状态，不出声。 */
  handleCues(cues: readonly Cue[]): void {
    for (const cue of cues) {
      const calls = this.router.route(cue);
      if (this.ctx === null || this.master === null || this.hidden) continue;
      for (const call of calls) this.play(call, this.ctx, this.master);
    }
  }

  private play(call: SfxCall, ctx: AudioContext, out: AudioNode): void {
    if (call.stop === true) {
      for (const voice of this.manager.stop(call.id)) this.silence(voice);
      return;
    }
    // 持续音（行驶声）已经在响就不重开：所有车共用一路。
    if (call.id === "sfx.drive" && this.manager.active(this.ports.nowMs()).some((v) => v.id === call.id)) return;
    const admission = this.manager.request(
      {
        id: call.id,
        durMs: this.ports.durationMs(call),
        ...(call.priority === undefined ? {} : { priority: call.priority }),
      },
      this.ports.nowMs(),
    );
    if (!admission.admitted) return;
    for (const victim of admission.evicted) this.silence(victim);
    const alive = new Set(this.manager.active(this.ports.nowMs()));
    for (const voice of this.live.keys()) if (!alive.has(voice)) this.live.delete(voice);
    this.live.set(admission.voice, this.ports.synth(ctx, out, call, dbToGain(this.params[call.id].gainDb)));
  }

  private silence(voice: Voice): void {
    this.live.get(voice)?.stop();
    this.live.delete(voice);
  }

  private stopAll(): void {
    for (const voice of this.manager.stopAll()) this.silence(voice);
  }
}

/** 浏览器里的真实能力：`AudioContext`、`performance.now()`、合成器（噪声缓冲与随机器每个上下文一份）。 */
export function browserPorts(win: Window & typeof globalThis, timbre: Timbre = "plain"): AudioPorts {
  const rng = new Mulberry32(0x5eed);
  const random = (): number => rng.next() / 4294967296;
  let buffer: { ctx: AudioContext; data: AudioBuffer } | null = null;
  return {
    createContext: () => new win.AudioContext(),
    nowMs: () => win.performance.now(),
    durationMs: (call) => durationMs(call, timbre),
    synth(ctx, out, call, gain) {
      if (buffer === null || buffer.ctx !== ctx) buffer = { ctx, data: noiseBuffer(ctx, random) };
      return synthesize(ctx, out, call, gain, buffer.data, random, timbre);
    },
  };
}

/** 接好浏览器事件：第一次手势解锁，页面隐藏 / 回到前台。 */
export function attachSfx(
  win: Window & typeof globalThis,
  params: Readonly<Record<SfxId, SfxParams>>,
  timbre: Timbre = "plain",
): SfxPlayer {
  const player = new SfxPlayer(params, browserPorts(win, timbre));
  win.addEventListener("pointerdown", () => player.unlock(), { capture: true });
  win.document.addEventListener("visibilitychange", () => player.setHidden(win.document.visibilityState === "hidden"));
  return player;
}
