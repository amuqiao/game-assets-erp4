// The only tag renderer (ADR-0035 §2): a value's look comes from its tone (decided in `dicts/`), never from the page.
import { Badge, Tag, Typography } from "antd";
import type { ReactNode } from "react";
import type { DictEntry, Tone } from "../dicts/tone.ts";

/** Category colours for game enum values, assigned by declaration order (ADR-0035 §2). */
export const ENUM_COLORS = ["cyan", "purple", "magenta", "geekblue", "lime", "orange"] as const;

export interface StatusTagProps {
  readonly tone: Tone;
  readonly children: ReactNode;
}

export function StatusTag({ tone, children }: StatusTagProps) {
  switch (tone.kind) {
    case "attention":
      return (
        <Tag color={tone.color} variant="solid">
          {children}
        </Tag>
      );
    case "settled":
      return (
        <Badge
          status={tone.dot}
          text={<Typography.Text type="secondary">{children}</Typography.Text>}
          style={{ whiteSpace: "nowrap" }}
        />
      );
    case "mark":
      return (
        <Tag color="blue" variant="outlined">
          {children}
        </Tag>
      );
    case "neutral":
      return <Tag>{children}</Tag>;
    case "enum":
      return <Tag color={ENUM_COLORS[tone.index % ENUM_COLORS.length] ?? "default"}>{children}</Tag>;
    case "grade":
      return tone.graded ? <Tag color="blue">{children}</Tag> : <Tag>{children}</Tag>;
  }
}

/** A platform enum value through its dictionary entry. */
export function DictTag<E extends string>({
  dict,
  value,
}: {
  readonly dict: Readonly<Record<E, DictEntry>>;
  readonly value: E;
}) {
  const entry = dict[value];
  return <StatusTag tone={entry.tone}>{entry.title}</StatusTag>;
}
