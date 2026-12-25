import {
  ApartmentOutlined,
  CloudOutlined,
  CopyOutlined,
  ExperimentOutlined,
  RightOutlined,
  StarOutlined,
} from "@ant-design/icons";
import { Button, Flex, Grid, Tag, Typography, theme } from "antd";
import type { JobType, Product } from "../../api/queries/games.ts";
import { JobTypeKey } from "../../components/production/job-reference.tsx";
import { methodDetails, type methodGroups } from "./methods.ts";
export function Choice({
  title,
  description,
  paid,
  kind,
  onClick,
  entry,
}: {
  readonly entry?: JobType;
  readonly title: string;
  readonly description: string;
  readonly paid: boolean;
  readonly kind?: JobType["kind"];
  readonly onClick: () => void;
}) {
  const { token } = theme.useToken();
  const details = entry?.production_method ? methodDetails(entry) : null;
  const compact = Grid.useBreakpoint().xs && details !== null;
  const route = entry?.production_method?.route;
  const fee = paid ? (
    <Typography.Text type="warning" style={{ flex: "none", fontSize: token.fontSizeSM }}>
      {details ? "按需付费" : "涉及付费"}
    </Typography.Text>
  ) : details ? (
    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
      免费
    </Typography.Text>
  ) : null;
  const Icon =
    kind === undefined
      ? StarOutlined
      : kind === "BATCH"
        ? CopyOutlined
        : kind === "COMPOSITE"
          ? ApartmentOutlined
          : paid
            ? CloudOutlined
            : ExperimentOutlined;
  const content = (
    <>
      {/* 类型键独立于配置按钮，复制时不进入配置页。 */}
      {compact ? null : (
        <Icon
          style={{
            background: token.colorPrimaryBg,
            color: token.colorPrimaryText,
            fontSize: 19,
            padding: 10,
            borderRadius: 8,
            flexShrink: 0,
          }}
        />
      )}
      <Flex vertical gap={2} style={{ flex: 1, minWidth: 0 }}>
        <Flex align="center" gap="small" wrap>
          {route ? (
            <Tag color="blue">
              {route.code} · {route.family}
            </Tag>
          ) : null}
          <Typography.Text strong>{title}</Typography.Text>
          {entry?.production_method?.purpose === "PREFERRED" ? <Tag color="blue">推荐</Tag> : null}
          {compact ? fee : null}
          {details?.mode ? (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {details.mode}
            </Typography.Text>
          ) : null}
        </Flex>
        <Typography.Paragraph
          type="secondary"
          ellipsis={details ? false : { rows: 1, tooltip: description }}
          style={{
            margin: 0,
            fontWeight: "normal",
            fontSize: 13,
            maxWidth: details ? "100%" : "52ch",
            whiteSpace: "normal",
          }}
        >
          {description}
        </Typography.Paragraph>
        {details?.sizes ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {details.sizes}
          </Typography.Text>
        ) : null}
        {route && entry ? (
          <span className="production-route-type">
            <JobTypeKey type={entry.type} />
          </span>
        ) : null}
      </Flex>
      {compact ? null : fee}
    </>
  );
  if (route)
    return (
      <Flex
        className="production-route"
        gap="middle"
        align="center"
        style={{ padding: "11px 8px", borderBottom: `1px solid ${token.colorBorderSecondary}` }}
      >
        {content}
        <Button
          className="production-route-config"
          type="link"
          aria-label={title}
          onClick={onClick}
          style={{ flexShrink: 0 }}
        >
          配置 <RightOutlined />
        </Button>
      </Flex>
    );
  return (
    <Button
      type="text"
      block
      aria-label={title}
      onClick={onClick}
      style={{
        height: "auto",
        whiteSpace: "normal",
        padding: "11px 8px",
        textAlign: "start",
        justifyContent: "start",
        borderBottom: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: 0,
      }}
    >
      <Flex align="center" gap="middle" style={{ width: "100%", minWidth: 0 }}>
        {content}
        <Typography.Text style={{ color: token.colorLink, whiteSpace: "nowrap" }}>
          {compact ? null : "配置 "}
          <RightOutlined />
        </Typography.Text>
      </Flex>
    </Button>
  );
}

export function MethodList({
  groups,
  products,
  onChoose,
}: {
  groups: ReturnType<typeof methodGroups>;
  products: readonly Product[];
  onChoose: (entry: JobType) => void;
}) {
  const row = (entry: JobType) => (
    <Choice
      key={entry.type}
      entry={entry}
      kind={entry.kind}
      title={entry.title}
      description={entry.description}
      paid={entry.paid}
      onClick={() => onChoose(entry)}
    />
  );
  return (
    <>
      {groups.standard.map(row)}
      {groups.calibration.length > 0 ? (
        <>
          <Typography.Title level={5} style={{ marginTop: 18, marginBottom: 0 }}>
            实验与标定
          </Typography.Title>
          {groups.calibration.map(row)}
        </>
      ) : null}
      {groups.related.length > 0 ? (
        <>
          <Typography.Title level={5} style={{ marginTop: 18 }}>
            关联生产
          </Typography.Title>
          {groups.related.map((job) => (
            <Button key={job.type} type="link" onClick={() => onChoose(job)}>
              {products.find((p) => p.id === job.production_method?.primary_product_id)?.title} · {job.title}{" "}
              <RightOutlined />
            </Button>
          ))}
        </>
      ) : null}
    </>
  );
}
