// The parameter form's reference widgets (ADR-0033): `x-ref.kind = ITEM` is the item picker over the referenced
// product's items (`items:search`, the chosen item read by id); `GRADE` is a select of the referenced product's grades
// (the ladder, L2); `IMAGE_EVIDENCE` is the evidence picker over the game's live evidence (M1, optionally one Job tree's; the
// chosen evidence read by id). They are rjsf widgets the page hands to `ParamsForm`; the game comes from the route.
import type { WidgetProps } from "@rjsf/utils";
import { getRouteApi } from "@tanstack/react-router";
import { Select } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { useProducts } from "../../api/queries/games.ts";
import { useEvidence } from "../../api/queries/images.ts";
import { type ItemRow, useGradeLadder, useItemSearch, useItemsByIds } from "../../api/queries/items.ts";
import {
  EVIDENCE_PAGE_SIZE,
  EvidencePicker,
  type EvidencePickerQuery,
} from "../../components/forms/evidence-picker.tsx";
import { ItemPicker, PICKER_PAGE_SIZE, type PickerQuery } from "../../components/forms/item-picker.tsx";
import { GradeTag, hasGradeLadder, ItemThumb } from "../../components/item/item-thumb.tsx";
import { audioCoverOf } from "../../lib/audio.ts";
import { evidenceContentUrl } from "../../lib/urls.ts";

const route = getRouteApi("/games/$gameId/production/new");

const productOf = (props: WidgetProps): string => {
  const product = props.options.product;
  if (typeof product !== "string") throw new Error(`x-ref of ${props.id} names no product`);
  return product;
};

export function ItemRefWidget(props: WidgetProps) {
  const { gameId } = route.useParams();
  const productId = productOf(props);
  const [query, setQuery] = useState<PickerQuery>({ q: "", grade: undefined, page: 1 });
  const [open, setOpen] = useState(false);
  const products = useProducts(gameId);
  const product = products.data?.items.find((p) => p.id === productId);
  const ladder = useGradeLadder(gameId, productId);
  const value = typeof props.value === "string" && props.value !== "" ? props.value : undefined;
  const rows = useItemSearch(
    gameId,
    {
      product_id: productId,
      ...(query.q ? { q: query.q } : {}),
      ...(query.grade ? { grade: [query.grade] } : {}),
      page: query.page,
      page_size: PICKER_PAGE_SIZE,
      sort: ["-created_at"],
    },
    open,
  );
  const chosen = useItemsByIds(gameId, value === undefined ? [] : [value]).data?.get(value ?? "");
  const thumb = (row: ItemRow, size: number | "cover") => (
    <ItemThumb
      gameId={gameId}
      thumbnail={row.thumbnail}
      product={product}
      alt={row.title}
      size={size}
      audio={audioCoverOf(gameId, row, product)}
    />
  );
  return (
    <ItemPicker
      id={props.id}
      value={value}
      onChange={(itemId) => props.onChange(itemId)}
      chosen={chosen ? { title: chosen.title, thumb: thumb(chosen, 32) } : null}
      productTitle={product?.title ?? productId}
      rows={rows.data}
      loading={rows.isFetching}
      query={query}
      onQuery={setQuery}
      grades={
        hasGradeLadder(ladder.data)
          ? ladder.data.grades.map((grade) => ({ value: grade.id, label: grade.title }))
          : null
      }
      renderThumb={(row) => thumb(row, "cover")}
      renderGrade={(row) => <GradeTag grade={row.grade} ladder={ladder.data} />}
      onOpenChange={setOpen}
      disabled={props.disabled === true || props.readonly === true}
    />
  );
}

export function GradeRefWidget(props: WidgetProps) {
  const { gameId } = route.useParams();
  const ladder = useGradeLadder(gameId, productOf(props));
  return (
    <Select<string>
      id={props.id}
      aria-label={props.label}
      allowClear
      placeholder={ladder.data?.grades.length === 0 ? "这个产品没有档位" : "不限"}
      loading={ladder.isPending}
      disabled={props.disabled === true || props.readonly === true}
      value={typeof props.value === "string" ? props.value : null}
      options={(ladder.data?.grades ?? []).map((grade) => ({ value: grade.id, label: grade.title }))}
      onChange={(grade) => props.onChange(grade ?? undefined)}
      style={{ minWidth: 200 }}
    />
  );
}

export function EvidenceRefWidget(props: WidgetProps) {
  const { gameId } = route.useParams();
  const [query, setQuery] = useState<EvidencePickerQuery>({ rootJobId: "", page: 1 });
  const [open, setOpen] = useState(false);
  const value = typeof props.value === "string" && props.value !== "" ? props.value : undefined;
  const rows = useEvidence(
    gameId,
    { ...(query.rootJobId ? { root_job_id: query.rootJobId } : {}), page: query.page, page_size: EVIDENCE_PAGE_SIZE },
    open,
  );
  const chosen = useEvidence(gameId, { id: value === undefined ? [] : [value] }, value !== undefined);
  return (
    <EvidencePicker
      id={props.id}
      value={value}
      onChange={(evidenceId) => props.onChange(evidenceId)}
      chosen={chosen.data === undefined ? undefined : (chosen.data.items.find((e) => e.id === value) ?? null)}
      rows={rows.data}
      loading={rows.isFetching}
      error={rows.error || chosen.error ? errorTitle(rows.error ?? chosen.error) : null}
      query={query}
      onQuery={setQuery}
      imageUrl={(evidenceId) => evidenceContentUrl(gameId, evidenceId)}
      onOpenChange={setOpen}
      disabled={props.disabled === true || props.readonly === true}
    />
  );
}
