import { useCallback, useEffect, useRef, useState } from "react";
import { useListen } from "../../components/content/audio-listen.tsx";
import { itemContentUrl } from "../../lib/urls.ts";

type Phase = "playing" | "waiting" | "paused" | "ended";
type QueuePosition = { id: string; index: number; total: number; label: string | undefined };
type ListenClip = { id: string };

/** 点击播放时冻结队列。收藏和筛选不会修改已经开始的比较。 */
export function useMatrixListen(gameId: string) {
  const { state, seek, locate, setPaused, release, setVolume } = useListen();
  const [failed, setFailed] = useState(false);
  const [loop, setLoop] = useState(false);
  const [gap, setGap] = useState(500);
  const [volume, volumeSet] = useState(0.7);
  const [current, setCurrent] = useState<QueuePosition | null>(null);
  const [phase, setPhase] = useState<Phase | null>(null);
  const active = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const advance = useRef<(() => void) | null>(null);
  const replay = useRef<(() => void) | null>(null);
  const version = useRef(0);
  const cycle = useRef(false);
  cycle.current = loop;

  const clearTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const stop = useCallback(() => {
    version.current += 1;
    clearTimer();
    advance.current = null;
    replay.current = null;
    if (active.current) {
      const src = active.current;
      release(src);
      active.current = null;
    }
    setCurrent(null);
    setPhase(null);
  }, [clearTimer, release]);
  const schedule = useCallback(() => {
    clearTimer();
    setPhase("waiting");
    timer.current = setTimeout(() => advance.current?.(), gap);
  }, [clearTimer, gap]);

  const play = useCallback(
    (clips: readonly ListenClip[], onClip?: (id: string) => void, from = 0, label?: string) => {
      stop();
      setFailed(false);
      const ids = clips.map((clip) => clip.id);
      const run = version.current;
      const next = (index: number, start: number) => {
        if (version.current !== run) return;
        const id = ids[index];
        if (!id) return;
        const src = itemContentUrl(gameId, id);
        active.current = src;
        onClip?.(id);
        setCurrent({ id, index: index + 1, total: ids.length, label });
        setPhase("playing");
        seek(src, start, {
          onEnded: () => {
            if (version.current !== run) return;
            const last = index + 1 === ids.length;
            if (last && !cycle.current) {
              setPhase("ended");
              return;
            }
            advance.current = () => {
              advance.current = null;
              if (last && !cycle.current) setPhase("ended");
              else next(last ? 0 : index + 1, 0);
            };
            schedule();
          },
        });
      };
      replay.current = () => next(0, 0);
      next(0, from);
    },
    [gameId, schedule, seek, stop],
  );

  function pause() {
    if (!active.current) return;
    clearTimer();
    setPaused(active.current, true);
    setPhase("paused");
  }
  function resume() {
    if (!active.current) return;
    if (advance.current) schedule();
    else {
      setPaused(active.current, false);
      setPhase("playing");
    }
  }
  const isCurrent = active.current !== null && active.current === state.src;
  const canLocate = isCurrent && !advance.current && Number.isFinite(state.duration) && state.duration > 0;
  const time = isCurrent ? (phase === "ended" || advance.current ? state.duration : state.time) : 0;
  function scrub(from: number) {
    if (!canLocate || !active.current) return;
    locate(active.current, from);
    if (phase === "ended") setPhase("paused");
  }
  const reset = useCallback(() => {
    if (active.current) locate(active.current, 0);
    stop();
  }, [locate, stop]);

  useEffect(() => {
    setVolume(volume);
  }, [volume, setVolume]);
  useEffect(() => {
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("blur", stop);
      stop();
      setVolume(1);
    };
  }, [stop, setVolume]);
  useEffect(() => {
    if (state.failed && active.current === state.src) {
      setFailed(true);
      stop();
    }
  }, [state.failed, state.src, stop]);

  return {
    failed,
    state,
    current,
    phase,
    time,
    canLocate,
    loop,
    setLoop,
    gap,
    setGap,
    volume,
    setVolume: volumeSet,
    play,
    pause,
    resume,
    replay: () => replay.current?.(),
    scrub,
    stop: reset,
  };
}

export type MatrixListen = ReturnType<typeof useMatrixListen>;
