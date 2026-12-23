import { Flex, Typography } from "antd";
import type { Exporter } from "../../api/queries/albums.ts";
import type { Product } from "../../api/queries/games.ts";

type Contract = NonNullable<Exporter["contracts"]>[number];
type Position = Contract["slots"][number];

/** 同一位置可交付多个角色，每条规格都来自游戏合同。 */
export function ContractPosition({
  position,
  products,
}: {
  readonly position: Position;
  readonly products: readonly Product[];
}) {
  const product = products.find((p) => p.id === position.product_id);
  return (
    <Flex vertical gap={4} role="group" aria-label={`必需位置 ${position.name}`}>
      <Flex justify="space-between" gap="small">
        <Typography.Text code>{position.name}</Typography.Text>
        <Typography.Text>{product?.title ?? position.product_id} · 1 件 · 必需</Typography.Text>
      </Flex>
      {position.outputs.map((output) => (
        <div key={output.role}>
          <Typography.Text type="secondary">{output.role} → </Typography.Text>
          <Typography.Text code>{output.key}</Typography.Text>
          <Typography.Text type="secondary">
            {" "}
            · {products.find((p) => p.id === output.product_id)?.title ?? output.product_id}
          </Typography.Text>
          <details>
            <summary style={{ cursor: "pointer" }}>查看规格</summary>
            <pre style={{ margin: "4px 0 0", whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 12 }}>
              {JSON.stringify(output.spec, null, 2)}
            </pre>
          </details>
        </div>
      ))}
    </Flex>
  );
}
