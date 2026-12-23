/** 页面仅拥有调度与交互；动作与画法由随包编译的模板拥有。 */
export interface MotionInstance {
  advance(seconds: number): void;
  ready(): void;
  cancel(): void;
  readonly frame: { readonly done: boolean };
}

export interface MotionScheduler {
  request(callback: (milliseconds: number) => void): number;
  cancel(id: number): void;
}

export interface MotionState {
  readonly paused: boolean;
  readonly hidden: boolean;
  readonly ready: boolean;
  readonly done: boolean;
}

export interface MotionRuntimeOptions<T extends MotionInstance> {
  purpose: "PLAY" | "PREVIEW";
  create(): T;
  draw(motion: T): void;
  scheduler: MotionScheduler;
  hidden: boolean;
  changed(state: MotionState): void;
  failed(error: unknown): void;
}

export const MOTION_PREVIEW_SECONDS = 0.165;
export const NEXT_MOTION_PLAYBACK_RATE = { 1: 1.5, 1.5: 2, 2: 0.5, 0.5: 1 } as const;
export type MotionPlaybackRate = keyof typeof NEXT_MOTION_PLAYBACK_RATE;
export const DEFAULT_MOTION_PLAYBACK_RATE = 1;

export function createMotionRuntime<T extends MotionInstance>(options: MotionRuntimeOptions<T>) {
  let motion: T;
  let state: MotionState = { paused: false, hidden: options.hidden, ready: false, done: false };
  let disposed = false;
  let pending: number | null = null;
  let previous: number | null = null;
  let generation = 0;
  let playbackRate: MotionPlaybackRate = DEFAULT_MOTION_PLAYBACK_RATE;

  const stop = () => {
    generation += 1;
    if (pending !== null) options.scheduler.cancel(pending);
    pending = null;
    previous = null;
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    stop();
    motion?.cancel();
  };
  const guard = (operation: () => void) => {
    if (disposed) return;
    try {
      operation();
    } catch (error) {
      dispose();
      options.failed(error);
    }
  };
  const schedule = () => {
    if (disposed || options.purpose === "PREVIEW" || state.paused || state.hidden || state.done) return;
    const current = generation;
    pending = options.scheduler.request((now) => {
      if (disposed || current !== generation) return;
      pending = null;
      guard(() => {
        const deltaSeconds = previous === null ? 0 : (now - previous) / 1000;
        motion.advance(deltaSeconds * playbackRate);
        previous = now;
        options.draw(motion);
        if (motion.frame.done) {
          state = { ...state, done: true };
          stop();
          motion.cancel();
          options.changed(state);
        } else schedule();
      });
    });
  };
  const transition = (patch: Partial<MotionState>) => {
    stop();
    state = { ...state, ...patch };
    options.changed(state);
    schedule();
  };
  const replay = () =>
    guard(() => {
      stop();
      motion?.cancel();
      motion = options.create();
      state = { paused: false, hidden: state.hidden, ready: false, done: false };
      if (options.purpose === "PREVIEW") motion.advance(MOTION_PREVIEW_SECONDS);
      options.draw(motion);
      options.changed(state);
      schedule();
    });

  replay();
  return {
    dispose,
    replay,
    setPlaybackRate: (rate: MotionPlaybackRate) => {
      playbackRate = rate;
    },
    redraw: () => guard(() => options.draw(motion)),
    pause: () =>
      guard(() => {
        if (!state.done && options.purpose === "PLAY") transition({ paused: !state.paused });
      }),
    ready: () =>
      guard(() => {
        if (state.ready || state.done || options.purpose !== "PLAY") return;
        motion.ready();
        options.draw(motion);
        transition({ ready: true, paused: false });
      }),
    visibility: (hidden: boolean) =>
      guard(() => {
        if (state.hidden !== hidden) transition({ hidden });
      }),
  };
}
