// 宽屏在产品和表单之间保留上一级，实际选择始终由当前路由决定。
import { RightOutlined } from "@ant-design/icons";

import type { JobType, Preset, Product } from "../../api/queries/games.ts";
import type { methodGroups } from "./methods.ts";

function scrollSelected(node: HTMLButtonElement | null) {
  node?.scrollIntoView?.({ block: "nearest" });
}

export function MethodDirectory({
  groups,
  products,
  presets,
  job,
  preset,
  onChoose,
  onPreset,
}: {
  groups: ReturnType<typeof methodGroups>;
  products: readonly Product[];
  presets: readonly Preset[];
  job: JobType;
  preset: Preset | undefined;
  onChoose: (entry: JobType) => void;
  onPreset: (option: Preset) => void;
}) {
  const entry = job.production_method?.entry_type ?? job.type;
  const button = (id: string, title: string, selected: boolean, choose: () => void) => (
    <button
      key={id}
      ref={selected ? scrollSelected : null}
      aria-current={selected ? "step" : undefined}
      aria-label={title}
      type="button"
      onClick={() => {
        if (!selected) choose();
      }}
    >
      <span>{title}</span>
      {selected ? <RightOutlined aria-hidden /> : null}
    </button>
  );
  const row = (j: JobType) => {
    const route = j.production_method?.route;
    return button(
      j.type,
      route ? `${route.code} · ${route.family} · ${j.title}` : j.title,
      !preset && entry === j.type,
      () => onChoose(j),
    );
  };
  return (
    <nav className="production-methods directory-list" aria-label="生产方式目录">
      <h3>生产方式</h3>
      {groups.standard.map(row)}
      {groups.calibration.length > 0 ? (
        <>
          <h3>实验与标定</h3>
          {groups.calibration.map(row)}
        </>
      ) : null}
      {groups.related.length > 0 ? (
        <>
          <h3>关联生产</h3>
          {groups.related.map((j) =>
            button(
              j.type,
              `${products.find((p) => p.id === j.production_method?.primary_product_id)?.title} · ${j.title}`,
              false,
              () => onChoose(j),
            ),
          )}
        </>
      ) : null}
      {presets.length > 0 ? (
        <>
          <h3>预设</h3>
          {presets.map((p) => button(p.key, p.title, p.key === preset?.key, () => onPreset(p)))}
        </>
      ) : null}
    </nav>
  );
}
