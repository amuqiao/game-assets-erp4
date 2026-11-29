// The bottom batch bar (ADR-0034 §3, white-listed in ADR-0032 §2; Pro's FooterToolbar): shown only while something is
// selected, stuck to the bottom of the page body (the scroll area), with the count, the batch actions and 「清除」.
import { Button, Flex, Typography, theme } from "antd";
import type { ReactNode } from "react";

export interface BatchBarProps {
  readonly count: number;
  /** The batch actions; each reads the selected rows' `actions` or its own limits for being enabled. */
  readonly children: ReactNode;
  readonly onClear: () => void;
}

export function BatchBar({ count, children, onClear }: BatchBarProps) {
  const { token } = theme.useToken();
  if (count === 0) return null;
  return (
    <section
      aria-label="批量操作"
      style={{
        position: "sticky",
        bottom: 0,
        zIndex: 4,
        marginInline: -token.paddingMD,
        marginBottom: -token.paddingMD,
        padding: `${token.paddingSM}px ${token.paddingMD}px`,
        background: token.colorBgContainer,
        borderTop: `1px solid ${token.colorBorderSecondary}`,
        boxShadow: token.boxShadowTertiary,
      }}
    >
      <Flex align="center" justify="space-between" gap="middle" wrap>
        <Typography.Text>已选 {count} 项</Typography.Text>
        <Flex align="center" gap="small" wrap>
          {children}
          <Button type="link" onClick={onClear}>
            清除
          </Button>
        </Flex>
      </Flex>
    </section>
  );
}
