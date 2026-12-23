// The detail drawer and its in-drawer browsing (ADR-0034 §4). The open object is the URL's `open=<kind>:<id>`; the
// drawer's history lives on the router's history, so the browser's back button walks it too:
// - opening from a list pushes (depth 1); clicking another list row while open replaces and drops the way back;
// - following a link inside the drawer pushes (depth + 1) and records the current object's name as the way back;
// - 「← 返回：<名称>」 is `history.back()`; ×, Esc and a click outside go back `depth` entries, to before the drawer opened;
// - a refreshed or shared link did not open from a list: closing just removes `open` from the current entry.

import { type HistoryState, useRouter, useRouterState } from "@tanstack/react-router";
import { Button, Drawer, Flex, Typography } from "antd";
import { type ComponentType, createContext, type ReactNode, useContext } from "react";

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
  /** 宽度，默认 `DRAWER_WIDTH`；件详情更宽（ADR-0034 §8）。 */
  readonly width?: number | undefined;
  readonly children: ReactNode;
}

export const DRAWER_WIDTH = 720;

export function DetailDrawer({ open, title, history, extra, width = DRAWER_WIDTH, children }: DetailDrawerProps) {
  return (
    <Drawer
      open={open}
      size={width}
      styles={{ header: { paddingBlock: 16 }, body: { padding: 20 }, extra: { flexShrink: 0 } }}
      onClose={history.close}
      destroyOnHidden
      extra={extra}
      title={
        <Flex vertical gap={2}>
          {history.back === null ? null : (
            <Button
              type="link"
              size="small"
              onClick={history.goBack}
              style={{
                padding: 0,
                alignSelf: "flex-start",
                maxWidth: "100%",
                whiteSpace: "normal",
                height: "auto",
                textAlign: "start",
              }}
            >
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

/** What a detail does when a related object is clicked: browse to `ref` (`<kind>:<id>`), leaving `currentName` as the way back. */
export type OpenRef = (ref: string, currentName: string) => void;

export interface DetailProps {
  readonly gameId: string;
  readonly id: string;
  readonly open: OpenRef;
}

/** One kind of object the drawer shows: its title (with 「打开整页」), its actions and its body. */
export interface DetailKind {
  readonly Title: ComponentType<DetailProps>;
  readonly Extra?: ComponentType<DetailProps>;
  readonly Body: ComponentType<DetailProps>;
  /** 抽屉宽度，默认 `DRAWER_WIDTH`。 */
  readonly width?: number;
}

/**
 * The kinds the drawer can browse between, keyed by the ref's kind (`item`, `job`). The app shell, the composition root,
 * provides them: a detail links to an object of another page's kind (an item to the Job that made it, a Job to its
 * outputs) and the drawer replaces its content in place (ADR-0034 §4) while pages never import each other (ADR-0031 §1).
 */
export const DetailKindsContext = createContext<Readonly<Record<string, DetailKind>> | null>(null);

/** Splits `<kind>:<id>` at its first colon. */
export const splitRef = (ref: string): { readonly kind: string; readonly id: string } => {
  const at = ref.indexOf(":");
  if (at < 1) throw new Error(`not an object ref: ${ref}`);
  return { kind: ref.slice(0, at), id: ref.slice(at + 1) };
};

/** The detail drawer showing the URL's open object, whatever its kind. */
export function ObjectDrawer({
  gameId,
  openRef,
  history,
}: {
  readonly gameId: string;
  readonly openRef: string | undefined;
  readonly history: DrawerHistory;
}) {
  const kinds = useContext(DetailKindsContext);
  if (kinds === null) throw new Error("ObjectDrawer needs DetailKindsContext (provided by the app shell)");
  if (openRef === undefined)
    return (
      <DetailDrawer open={false} title={null} history={history}>
        {null}
      </DetailDrawer>
    );
  const { kind, id } = splitRef(openRef);
  const detail = kinds[kind];
  if (detail === undefined) throw new Error(`no detail registered for kind ${kind}`);
  const props: DetailProps = { gameId, id, open: history.openWithin };
  return (
    <DetailDrawer
      open
      history={history}
      width={detail.width}
      title={<detail.Title key={openRef} {...props} />}
      extra={detail.Extra ? <detail.Extra key={openRef} {...props} /> : undefined}
    >
      <detail.Body key={openRef} {...props} />
    </DetailDrawer>
  );
}
