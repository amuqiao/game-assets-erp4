// The parameter form's reference widgets (ADR-0033): `x-ref.kind = ITEM` is the item picker over the referenced
// product's items (`items:search`, the chosen item read by id); `GRADE` is a select of the referenced product's grades
// (the ladder, L2). They are rjsf widgets the page hands to `ParamsForm`; the game comes from the route.
import type { WidgetProps } from "@rjsf/utils";
import { getRouteApi } from "@tanstack/react-router";
import { Select } from "antd";
import { useState } from "react";
import { useProducts } from "../../api/queries/games.ts";
import { useGradeLadder, useItemSearch, useItemsByIds } from "../../api/queries/items.ts";
import { ItemPicker, PICKER_PAGE_SIZE, type PickerQuery } from "../../components/forms/item-picker.tsx";
import { GradeTag, ItemThumb } from "../../components/item/item-thumb.tsx";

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
  const thumb = (row: { title: string; thumbnail: { item_id: string } | null }, size: number | "cover") => (
    <ItemThumb gameId={gameId} thumbnail={row.thumbnail} product={product} alt={row.title} size={size} />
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
      grades={(ladder.data?.grades ?? []).map((grade) => ({ value: grade.id, label: grade.title }))}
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
