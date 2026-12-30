// 试听上下文（ADR-0042 §12，ADR-0032 §2 `AudioToggle` / `AudioPlayer` 共用）：全页只有一个 `<audio>`（`preload="none"`，点了才
// 载入），同一时刻只响一个，点别的即停；用到它的部件卸载（关抽屉、换页、列表翻页）时，若正在响的是它的就停。
// 只管播放状态，不认产品与件：谁来播只给一个 URL。
import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";

export interface ListenState {
  /** 当前选中的声音（正在响、暂停或载入中）；没有则 null。 */
  readonly src: string | null;
  readonly playing: boolean;
  /** 秒；`duration` 在元数据载入前为 0。 */
  readonly time: number;
  readonly duration: number;
  /** 当前这个声音载入或播放失败（如证据已过期）。 */
  readonly failed: boolean;
}

export interface PlayOptions {
  readonly loop?: boolean;
  readonly onEnded?: () => void;
  /** 从总时长的这个比例处开始（0–1）；点波形定位用。 */
  readonly from?: number;
}

export interface Listen {
  readonly state: ListenState;
  /** 播放 `src`（正在响的别的声音即停）；同一个声音正在响时暂停。 */
  readonly toggle: (src: string, options?: PlayOptions) => void;
  /** 从 `from` 处播放 `src`（点波形、拖时间条）。 */
  readonly seek: (src: string, from: number, options?: PlayOptions) => void;
  /** 调整当前声音的位置，保留播放或暂停状态。 */
  readonly locate: (src: string, from: number) => void;
  /** 暂停或继续当前声音，保留结束回调。 */
  readonly setPaused: (src: string, paused: boolean) => void;
  readonly setLoop: (src: string, loop: boolean) => void;
  /** 使用方卸载：若 `src` 是当前声音就停。 */
  readonly release: (src: string) => void;
  readonly setVolume: (volume: number) => void;
}

const IDLE: ListenState = { src: null, playing: false, time: 0, duration: 0, failed: false };

const mounted = (ref: RefObject<HTMLAudioElement | null>): HTMLAudioElement => {
  if (ref.current === null) throw new Error("the shared <audio> is not mounted");
  return ref.current;
};

const ListenContext = createContext<Listen | null>(null);

export function useListen(): Listen {
  const listen = useContext(ListenContext);
  if (listen === null) throw new Error("AudioListenProvider is missing: audio parts need the page's shared <audio>");
  return listen;
}

export function AudioListenProvider({ children }: { readonly children: ReactNode }) {
  const element = useRef<HTMLAudioElement>(null);
  const [state, setState] = useState<ListenState>(IDLE);
  // 刚换声音时元数据还没来，定位先记着，等 `loadedmetadata`。
  const pendingFrom = useRef<number | null>(null);
  const current = useRef<string | null>(null);
  const onEnded = useRef<(() => void) | undefined>(undefined);

  const start = useCallback((src: string, options: PlayOptions | undefined) => {
    const el = mounted(element);
    const loop = options?.loop ?? false;
    onEnded.current = options?.onEnded;
    if (current.current !== src) {
      current.current = src;
      pendingFrom.current = options?.from ?? null;
      el.src = src;
      el.loop = loop;
      setState({ ...IDLE, src });
    } else {
      el.loop = loop;
      if (options?.from !== undefined) {
        if (Number.isFinite(el.duration)) el.currentTime = options.from * el.duration;
        else pendingFrom.current = options.from;
      }
    }
    el.play().catch((error: unknown) => {
      // 换声音时上一个载入被打断是正常的；其余（过期、解码失败）显示失败，不吞。
      if (error instanceof DOMException && error.name === "AbortError") return;
      setState((s) => (s.src === src ? { ...s, playing: false, failed: true } : s));
    });
  }, []);

  const toggle = useCallback(
    (src: string, options?: PlayOptions) => {
      if (current.current === src && !mounted(element).paused) mounted(element).pause();
      else start(src, options);
    },
    [start],
  );
  const seek = useCallback(
    (src: string, from: number, options?: PlayOptions) => start(src, { ...options, from }),
    [start],
  );
  const locate = useCallback((src: string, from: number) => {
    const el = element.current;
    if (current.current !== src || !el || !Number.isFinite(el.duration)) return;
    const time = el.duration * from;
    el.currentTime = time;
    setState((s) => (s.src === src ? { ...s, time } : s));
  }, []);
  const setPaused = useCallback(
    (src: string, paused: boolean) => {
      if (current.current !== src) return;
      const el = mounted(element);
      if (paused) el.pause();
      else start(src, { loop: el.loop, ...(onEnded.current && { onEnded: onEnded.current }) });
    },
    [start],
  );
  const setLoop = useCallback((src: string, loop: boolean) => {
    if (current.current === src) mounted(element).loop = loop;
  }, []);
  const release = useCallback((src: string) => {
    if (current.current !== src) return;
    // 整个页面卸载时 <audio> 已先没了，没有东西可停。
    element.current?.pause();
    current.current = null;
    pendingFrom.current = null;
    onEnded.current = undefined;
    setState(IDLE);
  }, []);

  const setVolume = useCallback((volume: number) => {
    if (element.current) element.current.volume = volume;
  }, []);

  const listen = useMemo<Listen>(
    () => ({ state, toggle, seek, locate, setPaused, setLoop, release, setVolume }),
    [state, toggle, seek, locate, setPaused, setLoop, release, setVolume],
  );
  return (
    <ListenContext value={listen}>
      {children}
      {/* biome-ignore lint/a11y/useMediaCaption: a sound has no transcript */}
      <audio
        ref={element}
        preload="none"
        onPlay={() => setState((s) => ({ ...s, playing: true, failed: false }))}
        onPause={() => setState((s) => ({ ...s, playing: false }))}
        onEnded={() => {
          setState((s) => ({ ...s, playing: false, time: 0 }));
          onEnded.current?.();
        }}
        onError={() => setState((s) => (s.src === null ? s : { ...s, playing: false, failed: true }))}
        onLoadedMetadata={(event) => {
          const el = event.currentTarget;
          if (pendingFrom.current !== null) el.currentTime = pendingFrom.current * el.duration;
          pendingFrom.current = null;
          setState((s) => ({ ...s, duration: el.duration }));
        }}
        onTimeUpdate={(event) => {
          // 先取值：更新函数晚于事件处理，那时 currentTarget 已被 React 清空。
          const time = event.currentTarget.currentTime;
          setState((s) => ({ ...s, time }));
        }}
      />
    </ListenContext>
  );
}
