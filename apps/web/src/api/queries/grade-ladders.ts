// 档位阶梯编辑（ADR-0023 §4，ADR-0040 L2–L5）：读阶梯并保留读到的 `ETag`（L2）；以它作 `If-Match` 整体保存（L3）、
// 回到代码默认（L4，同样带 `If-Match`）；试算只算不存（L5：各档新旧件数与变档样本）。保存与回到默认会重判该产品的全部件，
// 所以随后重读阶梯、件与计数、以及配置问题（失效的运行时阶梯就是一条配置问题，ADR-0013 §3）。`412` 表示读后阶梯已变
// （别处保存过，或代码默认变了），页面提示重新加载。
import type { components } from "@erp4/api-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api, unwrap } from "../client.ts";

type Schemas = components["schemas"];
export type Grade = Schemas["Grade"];
export type GradeLadderPreview = Schemas["GradeLadderPreview"];

/** 阶梯与读到它时的 `ETag`：下一次写操作的 `If-Match`。 */
export interface LadderHead {
  readonly ladder: Schemas["GradeLadder"];
  readonly etag: string;
}

const CLIENT = { "x-client": "WORKBENCH" as const };
const ladderPath = (gameId: string, productId: string) => ({ game_id: gameId, product_id: productId });
/** 挂在普通阶梯查询（`useGradeLadder`）的键下，重读其一即重读两者。 */
const headKey = (gameId: string, productId: string) => [gameId, "grade-ladder", productId, "head"];

/** 保存或回到默认会改变的：各处阶梯读取、重判后的件与计数、配置问题。 */
const CHANGED = ["grade-ladder", "grade-ladders", "items", "item", "items-by-id", "item-counts", "config-issues"];

/** 写操作是否因读后阶梯已变而被拒。 */
export const isStaleLadder = (error: unknown): boolean => error instanceof ApiError && error.status === 412;

/** L2 连同 `ETag`；响应缺 `ETag` 直接报错，不当作不能写的阶梯。 */
export const useLadderHead = (gameId: string, productId: string) =>
  useQuery({
    queryKey: headKey(gameId, productId),
    queryFn: async (): Promise<LadderHead> => {
      const result = await api.GET("/api/games/{game_id}/grade-ladders/{product_id}", {
        params: { path: ladderPath(gameId, productId) },
      });
      const ladder = unwrap(result);
      const etag = result.response.headers.get("ETag");
      if (etag === null) throw new Error("grade ladder response has no ETag header");
      return { ladder, etag };
    },
  });

function useLadderWrite<V>(gameId: string, productId: string, write: (variables: V, etag: string) => Promise<unknown>) {
  const client = useQueryClient();
  const reread = () =>
    Promise.all(CHANGED.map((resource) => client.invalidateQueries({ queryKey: [gameId, resource] })));
  return useMutation({
    mutationFn: async (variables: V) => {
      const head = client.getQueryData<LadderHead>(headKey(gameId, productId));
      if (head === undefined) throw new Error("grade ladder head not loaded; cannot write");
      return write(variables, head.etag);
    },
    onSuccess: reread,
  });
}

/** L3：整体覆盖阶梯。 */
export const useSaveLadder = (gameId: string, productId: string) =>
  useLadderWrite(gameId, productId, async (grades: Grade[], etag) =>
    unwrap(
      await api.PUT("/api/games/{game_id}/grade-ladders/{product_id}", {
        params: { path: ladderPath(gameId, productId), header: { ...CLIENT, "if-match": etag } },
        body: { grades },
      }),
    ),
  );

/** L4：回到代码默认（代码没给默认时回到无阶梯）。 */
export const useResetLadder = (gameId: string, productId: string) =>
  useLadderWrite(gameId, productId, async (_: undefined, etag) =>
    unwrap(
      await api.DELETE("/api/games/{game_id}/grade-ladders/{product_id}", {
        params: { path: ladderPath(gameId, productId), header: { ...CLIENT, "if-match": etag } },
      }),
    ),
  );

/** L5：试算这条阶梯的效果，不落库。 */
export const usePreviewLadder = (gameId: string, productId: string) =>
  useMutation({
    mutationFn: async (grades: Grade[]): Promise<GradeLadderPreview> =>
      unwrap(
        await api.POST("/api/games/{game_id}/grade-ladders/{product_id}:preview", {
          params: { path: ladderPath(gameId, productId), header: CLIENT },
          body: { grades },
        }),
      ),
  });
