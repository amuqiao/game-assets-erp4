import { sizePreset } from "../../src/shared/sizes.ts";
import type { Manifest } from "./contracts.ts";

type Sample = Manifest["samples"][number];

export interface SourceSummary {
  readonly strategy: string;
  readonly version: string;
  attempts: number;
  received: number;
  failed: number;
  unfinished: number;
  knownCostUsd: number;
  unknownCosts: number;
}

export interface ProcessorSummary {
  readonly strategy: string;
  readonly sourceVersion: string;
  readonly processor: string;
  readonly processorVersion: string;
  attempts: number;
  exactSize: number;
  ready: number;
  rejected: number;
  failed: number;
  evaluated: number;
  pictureHits: number;
}

export interface CardComparison {
  readonly card: string;
  readonly samples: readonly Sample[];
}

/** 每个样本代表一次原画尝试。原画费用只在来源汇总计一次，不随规整器数量增加。 */
export function summarizeComparison(manifest: Manifest): {
  sources: SourceSummary[];
  processors: ProcessorSummary[];
  cards: CardComparison[];
  withoutCard: number;
  singletons: number;
} {
  const target = sizePreset(manifest.size);
  const ids = new Set<string>();
  const sources = new Map<string, SourceSummary>();
  const processors = new Map<string, ProcessorSummary>();
  const cards = new Map<string, Sample[]>();
  let withoutCard = 0;
  for (const sample of manifest.samples) {
    if (ids.has(sample.id)) throw Error(`Duplicate experiment sample: ${sample.id}`);
    ids.add(sample.id);
    if (sample.source.usage !== "candidate" || sample.source.role !== "whole") continue;
    const source = sample.source;
    const key = JSON.stringify([source.strategy, source.version]);
    let summary = sources.get(key);
    if (!summary) {
      summary = {
        strategy: source.strategy,
        version: source.version,
        attempts: 0,
        received: 0,
        failed: 0,
        unfinished: 0,
        knownCostUsd: 0,
        unknownCosts: 0,
      };
      sources.set(key, summary);
    }
    summary.attempts += 1;
    if (sample.error) summary.failed += 1;
    else if (sample.original) {
      summary.received += 1;
      if (!sample.results.length) summary.unfinished += 1;
    }
    if (source.cost_usd === null) summary.unknownCosts += 1;
    else summary.knownCostUsd += source.cost_usd;
    if (source.creative_card) {
      const group = cards.get(source.creative_card) ?? [];
      group.push(sample);
      cards.set(source.creative_card, group);
    } else withoutCard += 1;
    for (const result of sample.results) {
      const processorKey = JSON.stringify([source.strategy, source.version, result.processor, result.version]);
      let pipeline = processors.get(processorKey);
      if (!pipeline) {
        pipeline = {
          strategy: source.strategy,
          sourceVersion: source.version,
          processor: result.processor,
          processorVersion: result.version,
          attempts: 0,
          exactSize: 0,
          ready: 0,
          rejected: 0,
          failed: 0,
          evaluated: 0,
          pictureHits: 0,
        };
        processors.set(processorKey, pipeline);
      }
      pipeline.attempts += 1;
      if (result.actual_size?.[0] === target.width && result.actual_size[1] === target.height) pipeline.exactSize += 1;
      if (result.status === "READY") pipeline.ready += 1;
      if (result.status === "REJECTED") pipeline.rejected += 1;
      if (result.status === "FAILED") pipeline.failed += 1;
      if (result.evaluation) {
        pipeline.evaluated += 1;
        if (result.evaluation.picture_hit) pipeline.pictureHits += 1;
      }
    }
  }
  return {
    sources: [...sources.values()],
    processors: [...processors.values()],
    cards: [...cards].flatMap(([card, samples]) => (samples.length > 1 ? [{ card, samples }] : [])),
    withoutCard,
    singletons: [...cards.values()].filter((samples) => samples.length === 1).length,
  };
}
