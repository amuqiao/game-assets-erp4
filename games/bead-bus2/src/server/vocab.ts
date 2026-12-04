// 搭配类型的取值表（B2-0005 §1）：属性枚举、写画面与词表共用；纯数据，不依赖别的文件。

/** 搭配类型（B2-0005 §1）：`object` 角色带着或用着一件东西，`scene` 角色在一个地方；由搭配池决定。 */
export const PAIRING_KINDS = { object: "道具", scene: "场景" } as const;
export type PairingKind = keyof typeof PAIRING_KINDS;
