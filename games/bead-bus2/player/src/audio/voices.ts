// 发声管理（B2-0018 §5）：只管「这一声能不能响、顶掉谁」，不碰 WebAudio，所以可以用假时钟做单元测试。
// 规则：
// - 槽并发：每个槽有并发上限，超出时丢掉本槽最旧的一路；
// - 全局并发：总数 16，满了按优先级丢掉最低的一路（同优先级丢最旧的）；新声音比所有在响的都低就不响；
// - 保留：`sfx.tap` 保留 1 路，不会被别的槽抢占（非保留槽合计至多 globalMax − 1 路）；
// - 限流：个别槽有最小间隔，按墙钟计时（×2 不改变声音的疏密）。
// 参考的成熟实现：Phaser 的 WebAudioSoundManager 与 Howler 的发声池。它们管的是「已加载素材的 Sound 对象」，没有优先级抢占，
// 也没有墙钟限流；本游戏的占位音是现场合成的振荡器，所以只借「槽 + 上限 + 到期回收」的思路，自己写这一小块（约 100 行）。
import type { SfxId, SfxParams } from "../../../src/shared/index.ts";

export interface Voice {
  /** 发声序号，从 1 起，只增不减。 */
  readonly seq: number;
  readonly id: SfxId;
  readonly priority: number;
  readonly startMs: number;
  /** 自然结束的墙钟时刻；null 是持续音（要显式 `stop`）。 */
  readonly endMs: number | null;
}

export interface VoiceRequest {
  readonly id: SfxId;
  /** 覆盖槽的默认优先级（同一个槽的不同变体优先级不同，如弹窗）。 */
  readonly priority?: number;
  /** 时长（ms）；null 是持续音。 */
  readonly durMs: number | null;
}

export type Admission =
  | { readonly admitted: true; readonly voice: Voice; readonly evicted: readonly Voice[] }
  | { readonly admitted: false; readonly reason: "disabled" | "throttled" | "outranked" };

export interface VoiceLimits {
  readonly globalMax: number;
  /** 保留给它的槽：不被抢占，且为它留出 1 路全局并发。 */
  readonly reserved: SfxId;
  /** 各槽的最小间隔（ms，墙钟）。 */
  readonly minIntervalMs: Readonly<Partial<Record<SfxId, number>>>;
}

export const DEFAULT_LIMITS: VoiceLimits = {
  globalMax: 16,
  reserved: "sfx.tap",
  minIntervalMs: { "sfx.board": 60 },
};

export class VoiceManager {
  private readonly params: Readonly<Record<SfxId, SfxParams>>;
  private readonly limits: VoiceLimits;
  private voices: Voice[] = [];
  private readonly lastStart = new Map<SfxId, number>();
  private seq = 0;

  constructor(params: Readonly<Record<SfxId, SfxParams>>, limits: VoiceLimits = DEFAULT_LIMITS) {
    this.params = params;
    this.limits = limits;
  }

  /** 此刻在响的声音（到期的已回收）。 */
  active(nowMs: number): readonly Voice[] {
    this.prune(nowMs);
    return this.voices;
  }

  /** 请求发一声。被接纳时，`evicted` 是要立刻停掉的声音，调用方负责真正停下它们。 */
  request(req: VoiceRequest, nowMs: number): Admission {
    this.prune(nowMs);
    const slot = this.params[req.id];
    if (!slot.enabled) return { admitted: false, reason: "disabled" };
    const gap = this.limits.minIntervalMs[req.id];
    const last = this.lastStart.get(req.id);
    if (gap !== undefined && last !== undefined && nowMs - last < gap) return { admitted: false, reason: "throttled" };
    const priority = req.priority ?? slot.priority;
    const evicted: Voice[] = [];
    let pool = this.voices;
    const evict = (voice: Voice): void => {
      evicted.push(voice);
      pool = pool.filter((v) => v !== voice);
    };
    // 槽并发：丢本槽最旧的。
    for (;;) {
      const same = pool.filter((v) => v.id === req.id);
      if (same.length < slot.voices) break;
      evict(same[0] as Voice);
    }
    // 全局并发：非保留槽合计至多 globalMax − 1 路；保留槽满了也要进，丢最低优先级的非保留声音。
    const isReserved = req.id === this.limits.reserved;
    const cap = isReserved ? this.limits.globalMax : this.limits.globalMax - 1;
    for (;;) {
      const rival = pool.filter((v) => v.id !== this.limits.reserved);
      const total = isReserved ? pool.length : rival.length;
      if (total < cap) break;
      const victim = lowest(rival);
      if (victim === undefined) break;
      if (!isReserved && victim.priority > priority) return { admitted: false, reason: "outranked" };
      evict(victim);
    }
    const voice: Voice = {
      seq: ++this.seq,
      id: req.id,
      priority,
      startMs: nowMs,
      endMs: req.durMs === null ? null : nowMs + req.durMs,
    };
    this.voices = [...pool, voice];
    this.lastStart.set(req.id, nowMs);
    return { admitted: true, voice, evicted };
  }

  /** 停掉本槽在响的全部声音（持续音用），返回被停的。 */
  stop(id: SfxId): readonly Voice[] {
    const stopped = this.voices.filter((v) => v.id === id);
    this.voices = this.voices.filter((v) => v.id !== id);
    return stopped;
  }

  /** 停掉全部（页面隐藏、重新开始时）。 */
  stopAll(): readonly Voice[] {
    const stopped = this.voices;
    this.voices = [];
    return stopped;
  }

  private prune(nowMs: number): void {
    this.voices = this.voices.filter((v) => v.endMs === null || v.endMs > nowMs);
  }
}

/** 优先级最低的一路；同优先级取最旧的。 */
function lowest(voices: readonly Voice[]): Voice | undefined {
  let best: Voice | undefined;
  for (const v of voices) if (best === undefined || v.priority < best.priority) best = v;
  return best;
}
