// The detail drawer and its in-drawer browsing (ADR-0034 §4). The open object is the URL's `open=<kind>:<id>`; the
// drawer's history lives on the router's history, so the browser's back button walks it too:
// - opening from a list pushes (depth 1); clicking another list row while open replaces and drops the way back;
// - following a link inside the drawer pushes (depth + 1) and records the current object's name as the way back;
// - 「← 返回：<名称>」 is `history.back()`; ×, Esc and a click outside go back `depth` entries, to before the drawer opened;
// - a refreshed or shared link did not open from a list: closing just removes `open` from the current entry.

import { type HistoryState, useRouter, useRouterState } from "@tanstack/react-router";
import { Button, Drawer, Flex, Typography } from "antd";
import type { ReactNode } from "react";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /**
     * The drawer's place in the history: entries pushed since it opened, whether it opened from a list (else from the
     * URL itself), and the previous object's name.
     */
    drawer?: { readonly depth: number; readonly fromList: boolean; readonly back: string | null };
  }
}

export type DrawerState = NonNullable<HistoryState["drawer"]>;

/** How the page writes `open` into its own (typed) search: a push or a replace, with the drawer's history state. */
export type SetOpen = (
  open: string | undefined,
  options: { replace: boolean; drawer: DrawerState | undefined },
) => void;

export interface DrawerHistory {
  /** The previous object's name when there is one to go back to. */
  readonly back: string | null;
  /** Opens `ref` from a list row. */
  readonly openFromList: (ref: string) => void;
  /** Opens `ref` from a link inside the drawer showing `currentName`. */
  readonly openWithin: (ref: string, currentName: string) => void;
  readonly goBack: () => void;
  readonly close: () => void;
}

export function useDrawerHistory(isOpen: boolean, setOpen: SetOpen): DrawerHistory {
  const router = useRouter();
  const drawer = useRouterState({ select: (state) => state.location.state.drawer });
  const depth = drawer?.depth ?? 0;
  const fromList = drawer?.fromList ?? false;
  return {
    back: drawer?.back ?? null,
    openFromList: (ref) =>
      isOpen
        ? setOpen(ref, { replace: true, drawer: { depth, fromList, back: null } })
        : setOpen(ref, { replace: false, drawer: { depth: 1, fromList: true, back: null } }),
    openWithin: (ref, currentName) =>
      setOpen(ref, { replace: false, drawer: { depth: depth + 1, fromList, back: currentName } }),
    goBack: () => router.history.back(),
    close: () => (fromList ? router.history.go(-depth) : setOpen(undefined, { replace: true, drawer: undefined })),
  };
}

export interface DetailDrawerProps {
  readonly open: boolean;
  readonly title: ReactNode;
  readonly history: DrawerHistory;
  /** Right of the title: the object's main action. */
  readonly extra?: ReactNode;
  readonly children: ReactNode;
}

export const DRAWER_WIDTH = 720;

export function DetailDrawer({ open, title, history, extra, children }: DetailDrawerProps) {
  return (
    <Drawer
      open={open}
      size={DRAWER_WIDTH}
      onClose={history.close}
      destroyOnHidden
      extra={extra}
      title={
        <Flex vertical gap={2}>
          {history.back === null ? null : (
            <Button type="link" size="small" onClick={history.goBack} style={{ padding: 0, alignSelf: "flex-start" }}>
              ← 返回：{history.back}
            </Button>
          )}
          <Typography.Text strong style={{ fontSize: 16 }}>
            {title}
          </Typography.Text>
        </Flex>
      }
    >
      {children}
    </Drawer>
  );
}
