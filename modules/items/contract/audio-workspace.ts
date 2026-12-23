// 音频矩阵的编辑资料与正式册独立，Web 和 CLI 使用同一份严格输入。
import { z } from "zod";

const text = z.string().trim().min(1).max(4000);
const id = z.string().trim().min(1).max(120);
const itemId = z.uuid().toLowerCase();
const Cell = z.strictObject({ key: id, brief: text, items: z.array(itemId).max(200) });
const Direction = z.strictObject({ id, name: id, style: text, cells: z.array(Cell).max(200) });
const Choice = z.strictObject({ key: id, item_id: itemId, direction_id: id });
const Combination = z.strictObject({
  id,
  name: id,
  choices: z.array(Choice).max(200),
  baseline: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});
const Review = z.strictObject({ combination_id: id, snapshot: text, scene: text, note: text });
export const AudioWorkspace = z
  .strictObject({
    directions: z.array(Direction).max(100),
    stars: z.array(itemId).max(1000),
    combinations: z.array(Combination).max(100),
    reviews: z.array(Review).max(1000),
  })
  .meta({ id: "AudioWorkspace" });
export const AudioWorkspaceInput = z
  .strictObject({ activation: text, workspace: AudioWorkspace })
  .meta({ id: "AudioWorkspaceInput" });
export type AudioWorkspaceState = z.output<typeof AudioWorkspace>;
export const emptyAudioWorkspace = (): AudioWorkspaceState => ({
  directions: [],
  stars: [],
  combinations: [],
  reviews: [],
});
