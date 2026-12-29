import type WaveSurfer from "wavesurfer.js";

export type Bounds = { start: number; end: number };
export type Audition = Bounds & { attack: number; release: number; repeat: boolean; gap: number };

/** 区间与留白拼成一个缓冲，交给声卡时钟循环。动画帧只画游标。 */
export function excerpt(ctx: BaseAudioContext, input: AudioBuffer, spec: Audition) {
  const frames = (ms: number) => Math.round((ms * input.sampleRate) / 1000);
  const first = frames(spec.start);
  const count = frames(spec.end) - first;
  const attack = frames(spec.attack);
  const release = frames(spec.release);
  if (first < 0 || count <= 0 || first + count > input.length || attack + release > count) throw Error("无效选段");
  const out = ctx.createBuffer(input.numberOfChannels, count + (spec.repeat ? frames(spec.gap) : 0), input.sampleRate);
  for (let c = 0; c < input.numberOfChannels; c++) {
    const values = out.getChannelData(c);
    values.set(input.getChannelData(c).subarray(first, first + count));
    for (let i = 0; i < attack; i++) values[i] = ((values[i] as number) * i) / attack;
    for (let i = 0; i < release; i++) values[count - i - 1] = ((values[count - i - 1] as number) * i) / release;
  }
  return out;
}

export function createTransport(
  ctx: AudioContext,
  input: AudioBuffer,
  wave: WaveSurfer,
  status: (playing: "playing" | "paused" | "idle") => void,
) {
  const volume = ctx.createGain();
  volume.connect(ctx.destination);
  let node: AudioBufferSourceNode | undefined;
  let started = false;
  let frame = 0;
  function stop() {
    cancelAnimationFrame(frame);
    if (node) {
      node.onended = null;
      if (started) node.stop();
      started = false;
      node.disconnect();
      node = undefined;
    }
    status("idle");
  }
  return {
    stop,
    volume: (gain: number) => {
      volume.gain.value = gain;
    },
    async pauseOrResume() {
      const active = node;
      if (!active) return;
      if (ctx.state === "running") await ctx.suspend();
      else await ctx.resume();
      if (node === active) status(ctx.state === "running" ? "playing" : "paused");
    },
    async play(spec: Audition) {
      stop();
      const clip = ctx.createBufferSource();
      clip.buffer =
        !spec.start && !spec.repeat && !spec.release && !spec.attack && spec.end === Math.floor(input.duration * 1000)
          ? input
          : excerpt(ctx, input, spec);
      clip.loop = spec.repeat;
      clip.connect(volume);
      node = clip;
      await ctx.resume();
      if (node !== clip) return;
      const origin = ctx.currentTime;
      const period = clip.buffer.duration;
      clip.onended = () => {
        if (node === clip) {
          stop();
          wave.setTime(spec.start / 1000);
        }
      };
      clip.start(origin);
      started = true;
      status("playing");
      const animate = () => {
        const elapsed = ctx.currentTime - origin;
        wave.setTime(Math.min(spec.end / 1000, spec.start / 1000 + (clip.loop ? elapsed % period : elapsed)));
        frame = requestAnimationFrame(animate);
      };
      animate();
    },
  };
}
