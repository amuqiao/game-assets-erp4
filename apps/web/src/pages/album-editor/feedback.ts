// How the editor tells the viewer a write failed: after a `412` the album has been reread (the query layer did it), so
// the viewer is told that; anything else shows the problem's title (AGENTS §3 #12).
import { App } from "antd";
import { errorTitle } from "../../api/client.ts";
import { isStale } from "../../api/queries/albums.ts";

export const STALE_MESSAGE = "册已被修改，已刷新";

export function useWriteFailure() {
  const { message } = App.useApp();
  return (error: unknown) =>
    isStale(error) ? void message.warning(STALE_MESSAGE) : void message.error(errorTitle(error));
}
