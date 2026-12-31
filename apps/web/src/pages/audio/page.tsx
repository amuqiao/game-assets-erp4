import { MoreOutlined, PlayCircleOutlined, PlusOutlined } from "@ant-design/icons";
import "./review.css";
import { getRouteApi } from "@tanstack/react-router";
import {
  Alert,
  App,
  Button,
  Descriptions,
  Drawer,
  Dropdown,
  Flex,
  Input,
  Modal,
  Select,
  Skeleton,
  Typography,
} from "antd";
import { useMemo, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { useExporters } from "../../api/queries/albums.ts";
import {
  type AudioCue,
  type AudioHead,
  type AudioWorkspace,
  type Combination,
  type Direction,
  useAudioWorkspace,
  useSaveAudioWorkspace,
} from "../../api/queries/audio-workspace.ts";
import { useProducts } from "../../api/queries/games.ts";
import { type ItemRow, useItemsByIds } from "../../api/queries/items.ts";
import { PageContainer } from "../../components/page-container.tsx";
import { ApplyDialog } from "./apply-dialog.tsx";
import { BatchDialog } from "./batch-dialog.tsx";
import { CellEditor } from "./cell-editor.tsx";
import { DirectionEditor } from "./direction-editor.tsx";
import { useMatrixListen } from "./listen.ts";
import { candidateKeys, combinationSnapshot, matchesBatchDesign, setChoice } from "./model.ts";
import { Review } from "./review.tsx";
import type { Take } from "./review-grid.tsx";
import { SceneDialog } from "./scene-dialog.tsx";
import { SlotImport, type SlotTarget } from "./slot-import.tsx";
import { StarPreview } from "./star-preview.tsx";

const route = getRouteApi("/games/$gameId/audio");

export function AudioWorkspacePage() {
  const { gameId } = route.useParams();
  const query = useAudioWorkspace(gameId);
  if (query.isError)
    return (
      <PageContainer title="音频工作台">
        <Alert
          showIcon
          type="error"
          title={errorTitle(query.error)}
          action={<Button onClick={() => void query.refetch()}>重试</Button>}
        />
      </PageContainer>
    );
  if (!query.data)
    return (
      <PageContainer title="音频工作台">
        <Skeleton active />
      </PageContainer>
    );
  return <Workspace key={`${gameId}:${query.data.data.activation}`} gameId={gameId} head={query.data} />;
}

function Workspace({ gameId, head }: { readonly gameId: string; readonly head: AudioHead }) {
  const { workspace: w, design, eligible_ids } = head.data;
  const save = useSaveAudioWorkspace(gameId);
  const exporters = useExporters(gameId);
  const audioProduct = useProducts(gameId).data?.items.find((p) => p.id === "audio");

  const contract = exporters.data?.items.flatMap((e) => e.contracts ?? []).find((c) => c.id === design.contract_id);
  const optionalKeys = useMemo(() => new Set(contract?.slots.filter((s) => s.optional).map((s) => s.name)), [contract]);
  const specFor = (key: string) =>
    contract?.slots.find((s) => s.name === key)?.outputs.find((o) => o.key === key)?.spec;
  const { message } = App.useApp();
  const listen = useMatrixListen(gameId);
  const [combinationId, setCombinationId] = useState(w.combinations.at(-1)?.id);
  const [editDirection, setEditDirection] = useState<Direction | "new">();
  const [target, setTarget] = useState<SlotTarget>();
  const [editCell, setEditCell] = useState<{ cue: AudioCue; direction: Direction; source?: ItemRow | undefined }>();
  const [editingAt, setEditingAt] = useState(head.etag);
  const [detail, setDetail] = useState<AudioCue>();
  const spec = detail && specFor(detail.key);
  const [starPreview, setStarPreview] = useState(false);
  const [apply, setApply] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [sceneOpen, setSceneOpen] = useState(false);
  const [newCombination, setNewCombination] = useState(false);
  const [combinationName, setCombinationName] = useState("");
  const [copyingCombination, setCopyingCombination] = useState(false);
  const [preview, setPreview] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [scene, setScene] = useState("派车到离站");
  const [note, setNote] = useState("");
  const eligible = useMemo(() => new Set(eligible_ids), [eligible_ids]);
  const allCandidates = candidateKeys(w);
  const ids = [
    ...new Set([
      ...allCandidates.map((c) => c.item_id),
      ...w.combinations.flatMap((c) => c.choices.map((v) => v.item_id)),
    ]),
  ];
  const itemQuery = useItemsByIds(gameId, ids);
  const items = itemQuery.data ?? new Map();
  const combination = w.combinations.find((c) => c.id === combinationId);
  const protectedIds = new Map(w.stars.map((id) => [id, "已收藏，先取消收藏"]));
  for (const mix of w.combinations)
    for (const choice of mix.choices) protectedIds.set(choice.item_id, `组合「${mix.name}」正在使用`);
  const write = async (next: AudioWorkspace) => {
    await save.mutateAsync({ head, workspace: next });
  };
  const updateCombination = async (next: Combination) => {
    await write({ ...w, combinations: w.combinations.map((c) => (c.id === next.id ? next : c)) });
  };
  function report(promise: Promise<unknown>) {
    void promise.catch((error: unknown) => message.error(errorTitle(error)));
  }
  function star(id: string) {
    report(write({ ...w, stars: w.stars.includes(id) ? w.stars.filter((v) => v !== id) : [...w.stars, id] }));
  }
  function choose(key: string, take?: Take) {
    if (save.isPending) return;
    const next = combination ?? { id: crypto.randomUUID(), name: "试听组合", choices: [] };
    if (take) {
      const changed = setChoice(next, { key, direction_id: take.direction.id, item_id: take.id });
      if (combination) report(updateCombination(changed));
      else report(write({ ...w, combinations: [...w.combinations, changed] }).then(() => setCombinationId(changed.id)));
    } else if (combination)
      report(updateCombination({ ...combination, choices: combination.choices.filter((c) => c.key !== key) }));
  }
  const create = (copy: boolean) => {
    listen.stop();
    setCopyingCombination(copy);
    setCombinationName(copy && combination ? `${combination.name} 副本` : "");
    setNewCombination(true);
  };
  const hasChoices = !!combination?.choices.length;
  return (
    <PageContainer
      title="音频工作台"
      extra={
        <Flex gap="small" align="center" wrap>
          <Select
            aria-label="当前选件组合"
            placeholder="首次选用时创建组合"
            value={combination?.id}
            onChange={(id) => {
              listen.stop();
              setCombinationId(id);
            }}
            options={w.combinations.map((c) => ({ value: c.id, label: c.name }))}
            style={{ width: 174 }}
          />
          <Button aria-label="新建组合" title="新建组合" icon={<PlusOutlined />} onClick={() => create(false)} />
          <Button
            aria-label="预览替换"
            title="预览替换"
            disabled={!combination}
            onClick={() => {
              listen.stop();
              setPreview(true);
            }}
          >
            已选 {combination?.choices.length ?? 0}/{design.cues.length}
          </Button>
          <Button
            icon={<PlayCircleOutlined />}
            disabled={!hasChoices}
            onClick={() => {
              listen.stop();
              setSceneOpen(true);
            }}
          >
            场景重放
          </Button>
          <Dropdown
            trigger={["click"]}
            menu={{
              items: [
                { key: "copy", label: "另存组合", disabled: !combination, onClick: () => create(true) },
                {
                  key: "stars",
                  label: "从收藏选取",
                  disabled: !combination || !w.stars.length,
                  onClick: () => {
                    listen.stop();
                    setStarPreview(true);
                  },
                },
                {
                  key: "review",
                  label: "记录试听意见",
                  disabled: !combination,
                  onClick: () => {
                    listen.stop();
                    setReviewing(true);
                  },
                },
                {
                  key: "play",
                  label: "复制试玩命令",
                  disabled: !hasChoices,
                  onClick: () => {
                    if (combination)
                      report(
                        navigator.clipboard
                          .writeText(
                            `npm run audio:preview -- ${/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(combination.id) ? combination.id : `'${combination.id.replaceAll("'", "'\\''")}'`} --serve`,
                          )
                          .then(() => {
                            void message.success("试玩命令已复制");
                          }),
                      );
                  },
                },
              ],
            }}
          >
            <Button aria-label="组合操作" icon={<MoreOutlined />} />
          </Dropdown>
          <Button
            type="primary"
            disabled={!hasChoices || save.isPending}
            onClick={() => {
              listen.stop();
              setApply(true);
            }}
          >
            应用到册
          </Button>
        </Flex>
      }
    >
      <div className="audio-review">
        {save.isError && (
          <Alert
            type="error"
            showIcon
            title={errorTitle(save.error)}
            description="未保存此次修改，请核对重新读取的工作区。"
          />
        )}
        {itemQuery.isError && <Alert type="error" showIcon title={errorTitle(itemQuery.error)} />}
        {listen.failed && <Alert type="error" showIcon title="声音播放失败，请检查素材是否仍可读取或换浏览器重试" />}
        <Review
          optionalKeys={optionalKeys}
          gameId={gameId}
          view={head.data}
          items={items}
          product={audioProduct}
          mix={combination}
          listen={listen}
          busy={save.isPending}
          choose={choose}
          star={star}
          edit={(d) => {
            setEditingAt(head.etag);
            setEditDirection(d);
          }}
          importSlot={(cue, direction, file) => {
            setEditingAt(head.etag);
            setTarget({ cue, direction, file });
          }}
          manage={(cue, direction, source) => {
            setEditingAt(head.etag);
            setEditCell({ cue, direction, source });
          }}
          details={setDetail}
          batch={() => setBatchOpen(true)}
        />
      </div>
      {preview && combination && (
        <Drawer
          open
          title={`替换预览 · ${combination.name}`}
          onClose={() => {
            listen.stop();
            setPreview(false);
          }}
        >
          <Typography.Paragraph type="secondary">
            选用只改变当前组合。组合只替换选中的动作。要静音，请在目标册清空可选位置，再发布整册。
          </Typography.Paragraph>
          {listen.failed && <Alert type="error" title="声音播放失败，请检查素材件" />}
          <Flex vertical gap="middle">
            {design.cues.map((cue) => {
              const choice = combination.choices.find((c) => c.key === cue.key);
              const item = choice && items.get(choice.item_id);
              const playing = choice && listen.phase !== "ended" && listen.current?.id === choice.item_id;
              return (
                <Flex key={cue.key} gap="small" justify="space-between" align="center">
                  <Flex vertical style={{ minWidth: 0 }}>
                    <Typography.Text strong>
                      {cue.name} · {optionalKeys.has(cue.key) ? "可选" : "必填"}
                    </Typography.Text>
                    <Typography.Text type="secondary" ellipsis>
                      {choice ? (item?.title ?? "候选素材尚未读取") : "沿用"}
                    </Typography.Text>
                  </Flex>
                  {choice && (
                    <Button
                      disabled={!item}
                      onClick={() => {
                        if (playing) listen.stop();
                        else listen.play([{ id: choice.item_id }]);
                      }}
                    >
                      {playing ? "停止" : "试听"}
                    </Button>
                  )}
                </Flex>
              );
            })}
          </Flex>
        </Drawer>
      )}
      {editDirection !== undefined && (
        <DirectionEditor
          {...(editDirection === "new" ? {} : { direction: editDirection })}
          busy={save.isPending}
          onClose={() => setEditDirection(undefined)}
          onSave={async (direction) => {
            if (editingAt !== head.etag) throw new Error("工作区已更新，请关闭后重新打开编辑器核对最新内容");
            await write({
              ...w,
              directions:
                editDirection === "new"
                  ? [...w.directions, direction]
                  : w.directions.map((d) => (d.id === direction.id ? direction : d)),
            });
            setEditDirection(undefined);
          }}
        />
      )}
      {target && audioProduct && (
        <SlotImport
          gameId={gameId}
          product={audioProduct}
          target={target}
          directions={w.directions}
          type={specFor(target.cue.key)?.type as string | undefined}
          onClose={() => setTarget(undefined)}
          onLibrary={(direction) => {
            setTarget(undefined);
            setEditCell({ cue: target.cue, direction });
          }}
          onAdded={async (item, direction, edit) => {
            if (editingAt !== head.etag) throw new Error("工作区已更新，请从素材库重新关联已导入的原声");
            const cue = target.cue;
            const cell = direction.cells.find((c) => c.key === cue.key);
            const updated = {
              ...direction,
              cells: [
                ...direction.cells.filter((c) => c.key !== cue.key),
                { key: cue.key, brief: cell?.brief ?? cue.purpose, items: [...(cell?.items ?? []), item.id] },
              ],
            };
            const fresh = await save.mutateAsync({
              head,
              workspace: { ...w, directions: w.directions.map((d) => (d.id === direction.id ? updated : d)) },
            });
            setTarget(undefined);
            setEditingAt(fresh.etag);
            void message.success(`已加入「${direction.name}」的${cue.name}候选`);
            if (edit) setEditCell({ cue, direction: updated, source: item });
          }}
        />
      )}
      {editCell && (
        <CellEditor
          gameId={gameId}
          cue={editCell.cue}
          direction={editCell.direction}
          initialSource={editCell.source}
          stop={listen.stop}
          {...(specFor(editCell.cue.key) ? { spec: specFor(editCell.cue.key) } : {})}
          onListen={(id) => listen.play([{ id }])}
          protectedIds={protectedIds}
          occupied={allCandidates.filter((c) => c.direction_id !== editCell.direction.id).map((c) => c.item_id)}
          busy={save.isPending}
          onClose={() => {
            listen.stop();
            setEditCell(undefined);
          }}
          onSave={async (brief, cellItems) => {
            listen.stop();
            const d = editCell.direction;
            if (editingAt !== head.etag) throw new Error("工作区已更新，请关闭后重新打开编辑器核对最新内容");
            await write({
              ...w,
              directions: w.directions.map((v) =>
                v.id === d.id
                  ? {
                      ...v,
                      cells: [
                        ...v.cells.filter((c) => c.key !== editCell.cue.key),
                        { key: editCell.cue.key, brief, items: cellItems },
                      ],
                    }
                  : v,
              ),
            });
            setEditCell(undefined);
          }}
        />
      )}
      {combination && starPreview && (
        <StarPreview
          workspace={w}
          combination={combination}
          cues={design.cues}
          eligible={eligible}
          items={items}
          busy={save.isPending}
          onClose={() => setStarPreview(false)}
          onApply={async (next) => {
            await updateCombination(next);
            setStarPreview(false);
          }}
        />
      )}
      {batchOpen && (
        <BatchDialog
          gameId={gameId}
          head={head}
          effectKeys={design.cues.filter((c) => specFor(c.key)?.type === "SFX").map((c) => c.key)}
          onClose={() => setBatchOpen(false)}
          onAssociate={async (directionId, entries, basis) => {
            const direction = w.directions.find((d) => d.id === directionId);
            if (!direction) throw new Error("原设计方向已删除，先恢复或重新关联生产来源");
            if (!matchesBatchDesign(direction, head.data.activation, design.cues, basis))
              throw new Error(
                "任务采用的合同或设计说明已变化，不能作为当前设计结果。请保留原生产记录，按当前设计重新制作。",
              );
            const next = { ...direction, cells: [...direction.cells] };
            for (const entry of entries) {
              const cell = next.cells.find((c) => c.key === entry.key);
              if (cell)
                next.cells = next.cells.map((c) =>
                  c.key === entry.key ? { ...c, items: [...new Set([...c.items, entry.item_id])] } : c,
                );
              else
                next.cells.push({
                  key: entry.key,
                  brief: design.cues.find((c) => c.key === entry.key)?.requirements.join("，") ?? direction.style,
                  items: [entry.item_id],
                });
            }
            await write({ ...w, directions: w.directions.map((d) => (d.id === directionId ? next : d)) });
          }}
        />
      )}
      {sceneOpen && combination && (
        <SceneDialog
          gameId={gameId}
          combination={combination}
          activation={head.data.activation}
          onClose={() => setSceneOpen(false)}
        />
      )}
      {apply && combination && (
        <ApplyDialog
          gameId={gameId}
          combination={combination}
          contractDigest={contract?.digest}
          onClose={() => setApply(false)}
        />
      )}
      <Modal
        open={newCombination}
        title={copyingCombination ? "另存选件组合" : "新建选件组合"}
        okText="保存组合"
        confirmLoading={save.isPending}
        onCancel={() => setNewCombination(false)}
        okButtonProps={{ disabled: !combinationName.trim() }}
        onOk={() => {
          const id = crypto.randomUUID();
          const next: Combination = {
            id,
            name: combinationName.trim(),
            choices: copyingCombination ? [...(combination?.choices ?? [])] : [],
            ...(copyingCombination && combination?.baseline ? { baseline: combination.baseline } : {}),
          };
          report(
            write({ ...w, combinations: [...w.combinations, next] }).then(() => {
              setCombinationId(id);
              setNewCombination(false);
            }),
          );
        }}
      >
        <Input
          aria-label="选件组合名称"
          value={combinationName}
          onChange={(e) => setCombinationName(e.target.value)}
          placeholder="如周五试玩、第二版混搭"
        />
      </Modal>
      <Modal
        open={reviewing}
        title="记录本次试听意见"
        okText="保存意见"
        confirmLoading={save.isPending}
        okButtonProps={{ disabled: !note.trim() || !scene.trim() }}
        onCancel={() => setReviewing(false)}
        onOk={() => {
          if (combination)
            report(
              write({
                ...w,
                reviews: [
                  ...w.reviews,
                  {
                    combination_id: combination.id,
                    snapshot: combinationSnapshot(combination),
                    scene: scene.trim(),
                    note: note.trim(),
                  },
                ],
              }).then(() => {
                setReviewing(false);
                setNote("");
              }),
            );
        }}
      >
        <Flex vertical gap="small">
          <Input aria-label="试听场景" value={scene} onChange={(e) => setScene(e.target.value)} />
          <Input.TextArea
            aria-label="试听意见"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={4}
            placeholder="例如起步很满意，但关门掩盖了满座提示。请说明浏览器或设备。"
          />
          {w.reviews
            .filter((r) => r.combination_id === combination?.id)
            .map((r) => (
              <Typography.Paragraph key={`${r.snapshot}:${r.scene}:${r.note}`} type="secondary">
                {r.scene} · {r.note}
              </Typography.Paragraph>
            ))}
        </Flex>
      </Modal>
      <Drawer open={detail !== undefined} onClose={() => setDetail(undefined)} title={detail?.name} size={520}>
        {detail && (
          <Descriptions
            column={1}
            items={[
              { key: "purpose", label: "玩家应该听懂", children: detail.purpose },
              { key: "trigger", label: "触发场景", children: detail.trigger },
              {
                key: "delivery",
                label: "交付规格",
                children: spec
                  ? [
                      spec.type === "SFX" ? "音效" : spec.type === "MUSIC" ? "配乐" : spec.type,
                      spec.loop ? "循环" : "单次播放",
                      spec.channels === 1 ? "单声道" : spec.channels === 2 ? "双声道" : null,
                      typeof spec.max_duration_ms === "number" ? `最长 ${spec.max_duration_ms} ms` : null,
                      typeof spec.mix_lufs === "number" ? `目标 ${spec.mix_lufs} LUFS` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "尚未读取交付规格",
              },
              {
                key: "requirement",
                label: "设计要求",
                children: [
                  ...detail.requirements,
                  ...(detail.recommended_max_duration_ms === undefined
                    ? []
                    : [`建议时长不超过 ${detail.recommended_max_duration_ms} ms`]),
                ].join("；"),
              },
              { key: "avoid", label: "避免", children: detail.avoid.join("；") },
              { key: "acceptance", label: "如何验收", children: detail.acceptance.join("；") },
            ]}
          />
        )}
      </Drawer>
    </PageContainer>
  );
}
