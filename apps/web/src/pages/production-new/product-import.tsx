import { UploadOutlined } from "@ant-design/icons";
import { getRouteApi } from "@tanstack/react-router";
import { Button } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import type { Product } from "../../api/queries/games.ts";
import { useImportItem } from "../../api/queries/items.ts";
import { ImportDialog } from "../../components/item/import-dialog.tsx";

const route = getRouteApi("/games/$gameId/production/new");

// 文件导入只走素材库的同一组校验、幂等和详情页，不伪造生产任务。
export function ProductImport({ gameId, product, primary }: { gameId: string; product: Product; primary: boolean }) {
  const navigate = route.useNavigate();
  const mutation = useImportItem(gameId);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        aria-label={`导入${product.title}`}
        type={primary ? "primary" : "default"}
        icon={<UploadOutlined />}
        onClick={() => {
          mutation.reset();
          setOpen(true);
        }}
      >
        导入{product.title}
      </Button>
      {open ? (
        <ImportDialog
          importItem={mutation}
          errorTitle={errorTitle}
          product={product}
          onClose={() => setOpen(false)}
          onImported={(id) => {
            setOpen(false);
            void navigate({
              to: "/games/$gameId/items",
              params: { gameId },
              search: { product: product.id, open: `item:${id}` },
            });
          }}
        />
      ) : null}
    </>
  );
}
