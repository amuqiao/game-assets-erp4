// 执行方式 (ADR-0033, white-listed in ADR-0032 §2 as `ScheduleRuleEditor`): 立即 / 一次性 / 重复 / 条件 as a
// `Segmented`, the other modes unfolding only when chosen. 一次性 picks a minute with `DatePicker`; 重复 picks a
// frequency (every N minutes or hours, every day, some weekdays, one day of the month — a `TimePicker` for the time of
// day — or 「高级」, a cron typed by hand) and the time zone it is read in (the browser's by default); 条件 is 重复 plus
// the stock condition. Under a frequency: its words and the next five due times (`lib/cron`, the server's croner
// options); 「高级」 shows only the times. The pickers' own date values stay inside this component: the execution holds
// plain numbers and ISO instants (`lib/schedule-rule`).
import {
  Checkbox,
  DatePicker,
  Flex,
  Form,
  type GetProps,
  Input,
  InputNumber,
  Segmented,
  Select,
  TimePicker,
  Typography,
} from "antd";
import { useState } from "react";
import { browserTimezone, formatInZone, previewRuns, timezoneOptions } from "../../lib/cron.ts";
import {
  cronOf,
  describeFrequency,
  type Execution,
  type ExecutionMode,
  FREQUENCY_TITLES,
  type Frequency,
  type FrequencyKind,
  switchFrequency,
  WEEKDAYS,
  wholeMinute,
} from "../../lib/schedule-rule.ts";

type PickerValue = NonNullable<GetProps<typeof TimePicker>["value"]>;

interface Choice {
  readonly id: string;
  readonly title: string;
}

export interface ScheduleRuleEditorProps {
  readonly value: Execution;
  readonly onChange: (next: Execution) => void;
  /** The products a stock condition can watch, and the grades of the watched one. */
  readonly products: readonly Choice[];
  readonly grades: readonly Choice[];
  readonly disabled?: boolean;
}

const MODES: { value: ExecutionMode; label: string }[] = [
  { value: "now", label: "立即" },
  { value: "once", label: "一次性" },
  { value: "repeat", label: "重复" },
  { value: "condition", label: "条件" },
];
const KINDS = Object.entries(FREQUENCY_TITLES).map(([value, label]) => ({ value: value as FrequencyKind, label }));
// Monday first, as a week is read here.
const WEEK = [1, 2, 3, 4, 5, 6, 0].map((day) => ({ value: day, label: `周${WEEKDAYS[day]}` }));

/** The frequency's words and its next five due times, or why it has none. */
function Coming({ frequency, timezone }: { readonly frequency: Frequency; readonly timezone: string }) {
  const written = cronOf(frequency);
  const words = describeFrequency(frequency);
  const preview = "cron" in written ? previewRuns(written.cron, timezone, new Date()) : null;
  return (
    <Flex vertical gap={2} aria-label="未来 5 次">
      {words === null ? null : <Typography.Text>{words}</Typography.Text>}
      {preview === null ? null : "problem" in preview ? (
        <Typography.Text type="danger">{preview.problem}</Typography.Text>
      ) : (
        <Typography.Text type="secondary">
          未来 5 次{timezone === browserTimezone() ? "" : `（${timezone}）`}：
          <ol style={{ margin: 0, paddingInlineStart: 20 }}>
            {preview.runs.map((run) => (
              <li key={run.toISOString()}>{formatInZone(run, timezone)}</li>
            ))}
          </ol>
        </Typography.Text>
      )}
    </Flex>
  );
}

function FrequencyFields({ frequency, onChange }: { frequency: Frequency; onChange: (next: Frequency) => void }) {
  // The picker's value of the time of day; the frequency itself keeps hour and minute.
  const [clock, setClock] = useState<PickerValue | null>(null);
  const number = (label: string, value: number, min: number, max: number, set: (n: number) => void) => (
    <InputNumber
      aria-label={label}
      min={min}
      max={max}
      precision={0}
      value={value}
      style={{ width: 72 }}
      onChange={(next) => next !== null && set(next)}
    />
  );
  const f = frequency;
  return (
    <Flex gap="small" align="center" wrap>
      <Select<FrequencyKind>
        aria-label="频率"
        style={{ width: 140 }}
        value={f.kind}
        options={KINDS}
        onChange={(kind) => onChange(switchFrequency(f, kind))}
      />
      {f.kind === "minutes" ? (
        <>每 {number("间隔分钟", f.every, 1, 59, (every) => onChange({ ...f, every }))} 分钟</>
      ) : null}
      {f.kind === "hours" ? (
        <>
          每 {number("间隔小时", f.every, 1, 23, (every) => onChange({ ...f, every }))} 小时的第
          {number("第几分", f.minute, 0, 59, (minute) => onChange({ ...f, minute }))} 分
        </>
      ) : null}
      {f.kind === "weekly" ? (
        <Checkbox.Group<number>
          aria-label="星期"
          value={[...f.days]}
          options={WEEK}
          onChange={(days) => onChange({ ...f, days: [...days].sort((a, b) => a - b) })}
        />
      ) : null}
      {f.kind === "monthly" ? <>{number("几号", f.day, 1, 31, (day) => onChange({ ...f, day }))} 日</> : null}
      {"hour" in f ? (
        <TimePicker
          aria-label="时间"
          format="HH:mm"
          needConfirm={false}
          value={f.hour === null ? null : clock}
          onChange={(next) => {
            setClock(next);
            onChange({ ...f, hour: next?.hour() ?? null, minute: next?.minute() ?? null });
          }}
        />
      ) : null}
      {f.kind === "cron" ? (
        <Input
          aria-label="cron"
          placeholder="分 时 日 月 周，如 0 9 * * 1-5"
          style={{ width: 240, fontFamily: "monospace" }}
          value={f.cron}
          onChange={(event) => onChange({ ...f, cron: event.target.value })}
        />
      ) : null}
    </Flex>
  );
}

export function ScheduleRuleEditor({ value, onChange, products, grades, disabled = false }: ScheduleRuleEditorProps) {
  const [picked, setPicked] = useState<PickerValue | null>(null);
  const set = (patch: Partial<Execution>) => onChange({ ...value, ...patch });
  const { mode, condition } = value;
  const recurring = mode === "repeat" || mode === "condition";
  return (
    // No <form> of its own (it sits inside the parameter form); `disabled` reaches every control through the Form.
    <Form component={false} disabled={disabled} labelCol={{ flex: "72px" }} labelAlign="start" colon={false}>
      <Form.Item label="执行方式" style={mode === "now" ? { marginBottom: 0 } : {}}>
        <Segmented<ExecutionMode>
          aria-label="执行方式"
          value={mode}
          options={MODES}
          onChange={(m) => set({ mode: m })}
        />
      </Form.Item>
      {mode === "now" ? null : (
        <Form.Item label="名称">
          <Input
            aria-label="定时名称"
            maxLength={80}
            value={value.name}
            onChange={(event) => set({ name: event.target.value })}
          />
        </Form.Item>
      )}
      {mode === "once" ? (
        <Form.Item label="执行时间">
          <DatePicker
            aria-label="执行时间"
            showTime={{ format: "HH:mm" }}
            format="YYYY-MM-DD HH:mm"
            value={value.at === null ? null : picked}
            disabledDate={(day) => day.endOf("day").valueOf() < Date.now()}
            onChange={(next) => {
              setPicked(next);
              set({ at: next === null ? null : wholeMinute(next.valueOf()) });
            }}
          />
        </Form.Item>
      ) : null}
      {recurring ? (
        <Form.Item label={mode === "condition" ? "检查频率" : "频率"}>
          <FrequencyFields frequency={value.frequency} onChange={(frequency) => set({ frequency })} />
        </Form.Item>
      ) : null}
      {recurring ? (
        <Form.Item label="时区">
          <Select<string>
            aria-label="时区"
            showSearch
            style={{ width: 240 }}
            value={value.timezone}
            options={timezoneOptions(value.timezone).map((zone) => ({ value: zone, label: zone }))}
            onChange={(timezone) => set({ timezone })}
          />
        </Form.Item>
      ) : null}
      {mode === "condition" ? (
        <Form.Item label="条件">
          <Flex gap="small" align="center" wrap>
            当
            <Select<string>
              aria-label="条件产品"
              style={{ minWidth: 120 }}
              value={condition.product_id}
              options={products.map((p) => ({ value: p.id, label: p.title }))}
              onChange={(product_id) => set({ condition: { ...condition, product_id, grade: null } })}
            />
            中
            <Select<string>
              aria-label="条件档位"
              style={{ minWidth: 120 }}
              value={condition.grade ?? ""}
              options={[{ value: "", label: "任意档位" }, ...grades.map((g) => ({ value: g.id, label: g.title }))]}
              onChange={(grade) => set({ condition: { ...condition, grade: grade === "" ? null : grade } })}
            />
            的件少于
            <InputNumber
              aria-label="库存阈值"
              min={1}
              precision={0}
              value={condition.threshold}
              onChange={(threshold) => set({ condition: { ...condition, threshold } })}
            />
            件时才提交
          </Flex>
        </Form.Item>
      ) : null}
      {recurring ? (
        <Form.Item label=" ">
          <Coming frequency={value.frequency} timezone={value.timezone} />
        </Form.Item>
      ) : null}
    </Form>
  );
}
