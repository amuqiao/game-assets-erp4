import { useCallback, useEffect, useRef, useState } from "react";
import { useListen } from "../../components/content/audio-listen.tsx";
import { itemContentUrl } from "../../lib/urls.ts";

export type ListenClip = { id: string; label: string };

/** 点击播放时冻结队列。收藏和筛选不会修改已经开始的比较。 */
export function useMatrixListen(gameId: string) {
  const { state, seek, release, setVolume } = useListen();
  const [failed, setFailed] = useState(false);
  const [loop, setLoop] = useState(false);
  const [gap, setGap] = useState(500);
  const [volume, volumeSet] = useState(0.7);
  const [current, setCurrent] = useState<{ id: string; label: string; index: number; total: number } | null>(null);
  const active = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const version = useRef(0);
  const cycle = useRef(false);
  cycle.current = loop;
  const stop = useCallback(() => {
    version.current += 1;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    if (active.current) release(active.current);
    active.current = null;
    setCurrent(null);
  }, [release]);
  const play = useCallback(
    (clips: readonly ListenClip[], onClip?: (id: string) => void, from = 0) => {
      stop();
      setFailed(false);
      if (!clips.length) return;
      const frozen = clips.map((clip) => ({ ...clip }));
      const run = version.current;
      const next = (index: number) => {
        if (version.current !== run) return;
        const clip = frozen[index];
        if (!clip) return;
        const src = itemContentUrl(gameId, clip.id);
        active.current = src;
        onClip?.(clip.id);
        setCurrent({ id: clip.id, label: clip.label, index: index + 1, total: frozen.length });
        seek(src, from, {
          onEnded: () => {
            if (version.current !== run) return;
            const following = index + 1 < frozen.length ? index + 1 : cycle.current ? 0 : null;
            if (following === null) {
              stop();
              return;
            }
            timer.current = setTimeout(() => {
              if (following === 0 && !cycle.current) stop();
              else next(following);
            }, gap);
          },
        });
        from = 0;
      };
      next(0);
    },
    [gameId, gap, seek, stop],
  );
  useEffect(() => {
    setVolume(volume);
  }, [volume, setVolume]);
  useEffect(() => {
    const pause = () => stop();
    window.addEventListener("blur", pause);
    return () => {
      window.removeEventListener("blur", pause);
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
  return { failed, state, current, loop, setLoop, gap, setGap, volume, setVolume: volumeSet, play, stop };
}

export type MatrixListen = ReturnType<typeof useMatrixListen>;
