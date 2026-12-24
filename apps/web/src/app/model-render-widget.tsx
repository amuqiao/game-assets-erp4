// 复用模型详情的渲染列表。只有正式渲染能登记为交付图片，最终归属由服务端校验。
import type { WidgetProps } from "@rjsf/utils";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Alert, Flex, Pagination, Radio, Typography } from "antd";
import { useState } from "react";
import { errorTitle } from "../api/client.ts";
import { useModelRenders } from "../api/queries/model-renders.ts";
import { modelRenderUrl } from "../lib/urls.ts";

const route = getRouteApi("/games/$gameId");

export function ModelRenderWidget(props: WidgetProps) {
  const { gameId } = route.useParams();
  const model = props.options.model;
  if (typeof model !== "string" || !model)
    return <Typography.Text type="secondary">先选择三维模型，再选择正式渲染图。</Typography.Text>;
  return <RenderChoices key={model} gameId={gameId} model={model} field={props} />;
}

function RenderChoices({ gameId, model, field }: { gameId: string; model: string; field: WidgetProps }) {
  const [page, setPage] = useState(1);
  const records = useModelRenders(gameId, model, page);
  if (records.isPending) return <Typography.Text>正在读取渲染图…</Typography.Text>;
  if (records.error) return <Alert type="error" title={errorTitle(records.error)} />;
  const { items, page_size, total } = records.data;
  const images = items.filter((r) => r.recipe.purpose === "RENDER");
  return (
    <Flex vertical gap="small">
      {images.length ? (
        <Radio.Group
          aria-label={field.label}
          value={field.value}
          onChange={(e) => field.onChange(e.target.value)}
          disabled={Boolean(field.disabled || field.readonly)}
        >
          <Flex gap="middle" wrap>
            {images.map((r) => (
              <Radio key={r.id} value={r.id}>
                <Flex vertical gap={4} style={{ maxWidth: 172, overflowWrap: "anywhere" }}>
                  <img
                    alt=""
                    src={modelRenderUrl(gameId, model, r.id)}
                    style={{ width: 124, height: 88, objectFit: "contain", background: "#f4f6f9" }}
                  />
                  {r.name}
                </Flex>
              </Radio>
            ))}
          </Flex>
        </Radio.Group>
      ) : (
        <Typography.Text type="secondary">
          {total > page_size ? "本页没有正式渲染图，请翻页查看。" : "还没有正式渲染图，可在模型详情中创建。"}{" "}
          <Link to="/games/$gameId/items/$itemId" params={{ gameId, itemId: model }} target="_blank" rel="noreferrer">
            打开模型详情
          </Link>
        </Typography.Text>
      )}
      {field.value && !images.some((r) => r.id === field.value) ? (
        <Typography.Text type="secondary">已选记录不在本页，提交前将核对模型与记录的归属。</Typography.Text>
      ) : null}
      {total > page_size ? (
        <Pagination
          size="small"
          current={page}
          total={total}
          pageSize={page_size}
          showSizeChanger={false}
          onChange={setPage}
        />
      ) : null}
    </Flex>
  );
}
