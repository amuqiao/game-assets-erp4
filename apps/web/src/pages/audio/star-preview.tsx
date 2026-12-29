import { Alert, Flex, Modal, Select, Table } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import type { AudioCue, AudioWorkspace, Combination } from "../../api/queries/audio-workspace.ts";
import type { ItemRow } from "../../api/queries/items.ts";
import { setChoice, starSuggestions } from "./model.ts";

export function StarPreview({
  workspace,
  combination,
  cues,
  eligible,
  items,
  busy,
  onClose,
  onApply,
}: {
  readonly workspace: AudioWorkspace;
  readonly combination: Combination;
  readonly cues: readonly AudioCue[];
  readonly eligible: ReadonlySet<string>;
  readonly items: ReadonlyMap<string, ItemRow>;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onApply: (next: Combination) => Promise<void>;
}) {
  const [error, setError] = useState<unknown>();
  const [keys, setKeys] = useState<string[]>([]);
  const [directions, setDirections] = useState(workspace.directions.map((d) => d.id));
  const suggestions = starSuggestions(workspace, keys, directions);
  const ready = suggestions.filter(
    (s) => s.candidates.length === 1 && s.candidates[0] !== undefined && eligible.has(s.candidates[0].item_id),
  );
  const unresolved = suggestions.filter(
    (s) => s.candidates.length > 1 || s.candidates.some((c) => !eligible.has(c.item_id)),
  );
  return (
    <Modal
      open
      width={700}
      title={`按收藏为「${combination.name}」提出选件`}
      okText={`应用 ${ready.length} 项建议`}
      confirmLoading={busy}
      okButtonProps={{ disabled: !ready.length || unresolved.length > 0 }}
      onCancel={onClose}
      onOk={() => {
        void onApply(
          ready.reduce((next, row) => (row.candidates[0] ? setChoice(next, row.candidates[0]) : next), combination),
        ).catch(setError);
      }}
    >
      {error !== undefined && <Alert type="error" showIcon title={errorTitle(error)} />}
      <Alert
        showIcon
        type={unresolved.length ? "warning" : "info"}
        title={
          unresolved.length ? "存在多个收藏或仅供试听的候选，请先逐行明确选用" : "无收藏的用途保持当前选择，范围外不变"
        }
      />
      <Flex vertical gap="small" style={{ marginBlock: 12 }}>
        <Select
          aria-label="选取动作"
          mode="multiple"
          maxTagCount={3}
          placeholder="选择要更新的游戏动作"
          options={cues.map((c) => ({ label: c.name, value: c.key }))}
          value={keys}
          onChange={setKeys}
        />
        <Select
          aria-label="选取设计方向"
          mode="multiple"
          maxTagCount={3}
          placeholder="选择设计方向"
          options={workspace.directions.map((d) => ({ label: d.name, value: d.id }))}
          value={directions}
          onChange={setDirections}
        />
      </Flex>
      <Table
        size="small"
        rowKey="key"
        dataSource={suggestions}
        pagination={false}
        columns={[
          { title: "所选用途", render: (_, row) => cues.find((c) => c.key === row.key)?.name },
          {
            title: "目前选用",
            render: (_, row) => {
              const c = combination.choices.find((v) => v.key === row.key);
              return c ? (items.get(c.item_id)?.title ?? c.item_id) : "未选";
            },
          },
          {
            title: "收藏建议",
            render: (_, row) =>
              row.candidates.length
                ? row.candidates
                    .map(
                      (v) =>
                        `${items.get(v.item_id)?.title ?? v.item_id}${eligible.has(v.item_id) ? "" : "（仅供试听）"}`,
                    )
                    .join("、")
                : "保持原样",
          },
        ]}
      />
    </Modal>
  );
}
