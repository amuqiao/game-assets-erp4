// The list's keyboard cursor (ADR-0032 §2 `useRowCursor`, ADR-0034 §5), shared by the table and the cards: j / ↓ and
// k / ↑ move to the next / previous shown row, Enter opens the highlighted one, Space plays it when it is audio. While the drawer is open, moving opens
// the next row in it at once (the page's `openFromList`: a replace that drops the way back, ADR-0034 §4); while it is
// closed, moving highlights and focuses the row, so the row's own Enter handler and the browser's scrolling apply.
//
// Keys come from react-hotkeys-hook (ADR-0004 「M3 依赖」): it already ignores keys typed into inputs, textareas,
// selects, textbox-like roles and contenteditable. It has no IME guard of its own, so `ignoreEventWhen` drops keys of
// an IME composition (`isComposing`, or keyCode 229 that some browsers send for the composition's first key) and keys
// pressed while a modal is open. `useKey` matches the produced character, not the physical key (`code`), so j / k
// follow the keyboard layout.
import { useState } from "react";
import { type Options, useHotkeys } from "react-hotkeys-hook";

export interface RowCursorOptions {
  /** The keys of the rows shown, in order. */
  readonly keys: readonly string[];
  /** Whether the detail drawer is open (with this list's object or one browsed to inside it). */
  readonly drawerOpen: boolean;
  /** The list row open in the drawer, if the drawer shows one. */
  readonly openKey: string | undefined;
  /** Opens a row from the list (`DrawerHistory.openFromList`). */
  readonly onOpen: (key: string) => void;
  /**
   * 空格试听高亮行（ADR-0034 §5，ADR-0042 §12）：返回这一行是否处理了它（不是音频件就返回 false，空格照常）。
   * 焦点在输入框或按钮、链接上时不响应（它们自己处理空格）。
   */
  readonly onPlay?: (key: string) => boolean;
}

/** Whether a key press belongs to an IME composition. */
export const isComposing = (event: KeyboardEvent): boolean => event.isComposing || event.keyCode === 229;

const blocked = (event: KeyboardEvent): boolean =>
  isComposing(event) || document.querySelector(".ant-modal-wrap") !== null;

const MOVE: Options = { useKey: true, preventDefault: true, ignoreEventWhen: blocked };
// Enter only when nothing has focus: a focused row, button or link handles its own Enter.
const OPEN: Options = { useKey: true, ignoreEventWhen: (event) => blocked(event) || event.target !== document.body };

// Space leaves buttons and links alone: they handle it themselves (a play button would toggle twice). It matches the
// physical key (`code`): the library cannot name the space character with `useKey`, and Space is the same on every layout.
const PLAY: Options = {
  ignoreEventWhen: (event) =>
    blocked(event) || (event.target instanceof Element && event.target.closest("button, a, [role=button]") !== null),
};

function focusRow(key: string): void {
  const row = [...document.querySelectorAll<HTMLElement>("[data-row-key]")].find(
    (element) => element.getAttribute("data-row-key") === key,
  );
  row?.focus();
}

/** The highlighted row's key: the row open in the drawer, else the one the keys moved to. */
export function useRowCursor({ keys, drawerOpen, openKey, onOpen, onPlay }: RowCursorOptions): string | undefined {
  const [cursor, setCursor] = useState<string | undefined>(openKey);
  // A row opened by a click becomes the cursor, so closing the drawer leaves the highlight on it; an object browsed to
  // inside the drawer that is not a shown row leaves the cursor where it was.
  if (openKey !== undefined && openKey !== cursor && keys.includes(openKey)) setCursor(openKey);
  const current = cursor !== undefined && keys.includes(cursor) ? cursor : undefined;

  const move = (step: 1 | -1) => {
    if (keys.length === 0) return;
    const at = current === undefined ? -1 : keys.indexOf(current);
    const next = at === -1 ? (step === 1 ? 0 : keys.length - 1) : at + step;
    const key = keys[next];
    if (key === undefined) return;
    setCursor(key);
    if (drawerOpen) onOpen(key);
    else focusRow(key);
  };
  useHotkeys("j, down", () => move(1), MOVE);
  useHotkeys("k, up", () => move(-1), MOVE);
  useHotkeys("enter", () => current !== undefined && !drawerOpen && onOpen(current), OPEN);
  useHotkeys(
    "space",
    (event) => {
      if (current !== undefined && onPlay?.(current) === true) event.preventDefault();
    },
    PLAY,
  );
  return current;
}
