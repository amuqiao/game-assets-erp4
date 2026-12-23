import { getRouteApi } from "@tanstack/react-router";
import { Button, Card, Empty, Flex, Typography } from "antd";
import { PageContainer } from "../../components/page-container.tsx";
import { studiosFor } from "../../lib/studios.ts";

const route = getRouteApi("/games/$gameId/studios");

export function StudiosPage() {
  const { gameId } = route.useParams();
  const studios = studiosFor(gameId);
  return (
    <PageContainer
      surface
      title="游戏工作台"
      description="在新标签页打开本机制作工具。试制和预览不会替换已发布的素材。"
    >
      <Flex vertical gap="middle">
        {studios.length === 0 && <Empty description="当前游戏尚未构建本机工作台" />}
        {studios.map((studio) => (
          <Card
            variant="borderless"
            style={{ boxShadow: "none" }}
            key={studio.id}
            title={studio.title}
            extra={
              <Button type="primary" href={studio.base + "index.html"} target="_blank" rel="noopener">
                打开工作台
              </Button>
            }
          >
            <Typography.Paragraph>{studio.description}</Typography.Paragraph>
            <Flex gap="middle" vertical>
              {Array.from(new Set(studio.pages.map((page) => page.group)), (group) => (
                <Flex key={group ?? ""} align="center" gap="small" wrap>
                  {group && (
                    <Typography.Text strong style={{ minWidth: 56 }}>
                      {group}
                    </Typography.Text>
                  )}
                  {studio.pages
                    .filter((page) => page.group === group)
                    .map((page) => (
                      <Button key={page.id} href={studio.base + page.id + ".html"} target="_blank" rel="noopener">
                        {page.title}
                      </Button>
                    ))}
                </Flex>
              ))}
            </Flex>
          </Card>
        ))}
      </Flex>
    </PageContainer>
  );
}
