import { useQuery } from "@tanstack/react-query";
import { Alert } from "antd";
import { useEffect, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { checkProduction, Preflight } from "../../api/queries/preflight.ts";

// 仅对声明了原件预检的工艺启用。预览与提交用同一个显式种子。
export function usePreflight(
  gameId: string,
  raw: unknown,
  params: Record<string, unknown>,
  required: readonly string[],
) {
  const plan = raw === undefined ? null : Preflight.parse(raw);
  const item = plan && params[plan.input];
  const fields = Object.fromEntries((plan?.fields ?? []).map((key) => [key, params[key]]));
  const keyOf = (values: Record<string, unknown>) =>
    JSON.stringify(plan ? [values[plan.input], ...plan.fields.map((k) => values[k])] : []);
  const key = keyOf(params);
  const missing = plan?.fields.some((k) => required.includes(k) && params[k] === undefined);
  const [settled, setSettled] = useState("");
  useEffect(() => {
    if (!raw) return;
    const id = setTimeout(() => setSettled(key), 350);
    return () => clearTimeout(id);
  }, [raw, key]);
  const ready = !missing && plan !== null && typeof item === "string" && !!item && key === settled;
  const query = useQuery({
    queryKey: [gameId, "production-preflight", plan?.tool, key],
    enabled: ready,
    retry: false,
    queryFn: ({ signal }) => {
      if (!plan || typeof item !== "string") throw new Error("Missing input");
      return checkProduction(gameId, plan, item, fields, signal);
    },
  });
  if (!plan) return { view: null, blocked: false };
  if (!item) return { view: <Alert type="info" title="选好原料后自动预检" />, blocked: true };
  if (missing) return { view: <Alert type="info" title="填写必选参数后自动预检" />, blocked: true };
  if (!ready || query.isFetching) return { view: <Alert type="info" title="正在核对生产要求" />, blocked: true };
  if (query.isError)
    return { view: <Alert type="error" title="生产预检未通过" description={errorTitle(query.error)} />, blocked: true };
  const ok = query.data?.ok === true;
  return {
    blocked: !ok,
    matches: (values: Record<string, unknown>) => keyOf(values) === key,
    view: (
      <Alert
        showIcon
        type={ok ? "success" : "warning"}
        title={ok ? "生产预检通过" : "生产要求冲突"}
        description={
          <>
            {query.data?.summary}
            {typeof fields.seed === "number" && <div>本次种子 {fields.seed}</div>}
          </>
        }
      />
    ),
  };
}
