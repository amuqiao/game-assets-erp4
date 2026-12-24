import type { RJSFSchema } from "@rjsf/utils";
import { hashKey, useQueries } from "@tanstack/react-query";
import { Alert, Flex } from "antd";
import { useEffect, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { checkProduction, Preflight } from "../../api/queries/preflight.ts";
import { asSchema } from "../../components/params-form/schema-ui.ts";

// 原件逐项交给登记工具。种子派生属于服务端，表单只附上根种子和原始行号。
export function usePreflight(gameId: string, raw: unknown, params: Record<string, unknown>, schema: RJSFSchema) {
  const plan = raw === undefined ? null : Preflight.parse(raw);
  const rows = plan?.rows ? params[plan.rows] : null;
  const values = !plan ? [] : plan.rows ? (Array.isArray(rows) ? rows : []) : [params];
  const rowSchema = plan?.rows ? asSchema(asSchema(schema.properties?.[plan.rows])?.items) : schema;
  const required = rowSchema?.required ?? [];
  const entries = values.map((value: unknown, index) => {
    const row = value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
    const item = plan && row[plan.input];
    const fields = Object.fromEntries(
      (plan?.fields ?? []).flatMap((key) => (row[key] === undefined ? [] : [[key, row[key]]])),
    );
    if (plan?.rows) fields.batch = { seed: params.seed, index };
    const missing =
      (plan?.fields ?? []).some((key) => required.includes(key) && row[key] === undefined) ||
      Boolean(plan?.rows && (schema.required ?? []).some((key) => params[key] === undefined));
    return { item, fields, missing };
  });
  const keyOf = (current: Record<string, unknown>) => {
    if (!plan) return "";
    const list = plan.rows ? current[plan.rows] : [current];
    return hashKey([
      plan.tool,
      plan.input,
      plan.bytes,
      plan.rows,
      plan.rows ? current.seed : undefined,
      Array.isArray(list)
        ? list.map((value: unknown) => {
            const row = value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
            return [row[plan.input], ...plan.fields.map((field) => row[field])];
          })
        : [],
    ]);
  };
  const snapshot = keyOf(params);
  const [settled, setSettled] = useState("");
  useEffect(() => {
    if (!raw) return;
    const id = setTimeout(() => setSettled(snapshot), 350);
    return () => clearTimeout(id);
  }, [raw, snapshot]);
  const ready = plan !== null && snapshot === settled;
  const queries = useQueries({
    queries: entries.map(({ item, fields, missing }) => ({
      queryKey: [gameId, "production-preflight", plan?.tool, item, fields],
      enabled: ready && !missing && typeof item === "string" && !!item,
      retry: false,
      queryFn: ({ signal }: { signal: AbortSignal }) => {
        if (!plan || typeof item !== "string") throw new Error("Missing input");
        return checkProduction(gameId, plan, item, fields, signal);
      },
    })),
  });
  if (!plan) return { view: null, blocked: false };
  if (!entries.length) return { view: <Alert type="info" title="添加原料后自动预检" />, blocked: true };
  const checks = entries.map(({ item, fields, missing }, index) => {
    const query = queries[index];
    const prefix = plan.rows ? `第 ${index + 1} 项 · ` : "";
    if (!item) return { ok: false, title: `${prefix}选好原料后自动预检`, type: "info" as const };
    if (missing) return { ok: false, title: `${prefix}填写必选参数后自动预检`, type: "info" as const };
    if (!ready || !query || query.isPending || query.isFetching)
      return { ok: false, title: `${prefix}正在核对生产要求`, type: "info" as const };
    if (query.isError)
      return {
        ok: false,
        title: `${prefix}生产预检未通过`,
        type: "error" as const,
        description: errorTitle(query.error),
      };
    const ok = query.data?.ok === true;
    const seed = query.data?.resolved_seed ?? fields.seed;
    return {
      ok,
      title: `${prefix}${ok ? "生产预检通过" : "生产要求冲突"}`,
      type: ok ? ("success" as const) : ("warning" as const),
      description: (
        <>
          {query.data?.summary}
          {typeof seed === "number" && <div>本次种子 {seed}</div>}
        </>
      ),
    };
  });
  return {
    blocked: checks.some((entry) => !entry.ok),
    matches: (current: Record<string, unknown>) => keyOf(current) === snapshot,
    view: (
      <Flex vertical gap="small">
        {checks.map(({ ok: _, ...check }, index) => (
          <Alert key={JSON.stringify(entries[index])} showIcon {...check} />
        ))}
      </Flex>
    ),
  };
}
