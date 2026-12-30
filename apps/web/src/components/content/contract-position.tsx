import { Flex, Typography } from "antd";
import type { Exporter } from "../../api/queries/albums.ts";
import type { Product } from "../../api/queries/games.ts";

type Contract = NonNullable<Exporter["contracts"]>[number];
type Position = Contract["slots"][number];

/** 同一位置可交付多个角色，每条规格都来自游戏合同。 */
export function ContractPosition({
  position,
  contract,
  products,
}: {
  readonly contract: Contract;
  readonly position: Position;
  readonly products: readonly Product[];
}) {
  const product = products.find((p) => p.id === position.product_id);
  return (
    <Flex vertical gap={4} role="group" aria-label={`${position.optional ? "可选" : "必需"}位置 ${position.name}`}>
      <Flex justify="space-between" gap="small">
        <Typography.Text code>{position.name}</Typography.Text>
        <Typography.Text>
          {product?.title ?? position.product_id} · {position.optional ? "可留空" : "选 1 件"} ·{" "}
          {position.outputs.length} 项输出
        </Typography.Text>
      </Flex>
      <SharedOutputs contract={contract} name={position.name} />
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

/** 从 G7 已登记的键计算共同使用方，在填写前提示，避免换件时才发现冲突。 */
export function SharedOutputs({ contract, name }: { readonly contract: Contract; readonly name: string }) {
  const position = contract.slots.find((s) => s.name === name);
  if (!position) return null;
  return (
    <>
      {[...new Set(position.outputs.map((o) => o.key))].map((key) => {
        const consumers = contract.slots.filter((s) => s.name !== name && s.outputs.some((o) => o.key === key));
        return consumers.length ? (
          <Typography.Text type="secondary" key={key} style={{ overflowWrap: "anywhere" }}>
            {key} 与 {consumers.map((s) => s.name).join("、")} 共用原件。更换这份原件时需同步换件。
          </Typography.Text>
        ) : null;
      })}
    </>
  );
}
