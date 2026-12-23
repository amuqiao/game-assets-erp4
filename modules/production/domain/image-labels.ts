// 建模镜像标签：镜像构建时写入建模源码摘要，受理与配置检查据此在宿主侧核对镜像与声明一致。

/** 构建脚本写入的标签名，取值为建模源码包的 source_sha256。 */
export const SOURCE_LABEL = "erp4.source_sha256";

/** 镜像检查结果：标签缺失与镜像不存在、Docker 不可用分开表达，调用方如实报告。 */
export type ImageInspection =
  | { readonly state: "found"; readonly labels: Readonly<Record<string, string>> }
  | { readonly state: "missing" }
  | { readonly state: "unavailable" };
export type ImageInspector = (imageId: string) => Promise<ImageInspection>;

export type ImageProblemKind = "IMAGE_MISSING" | "DOCKER_UNAVAILABLE" | "LABEL_MISSING" | "SOURCE_MISMATCH";
export interface ImageProblem {
  readonly kind: ImageProblemKind;
  readonly title: string;
  readonly detail: string;
}

/** 镜像是否满足声明的源码摘要。满足返回 null。 */
export function imageProblem(imageId: string, expected: string, inspection: ImageInspection): ImageProblem | null {
  if (inspection.state === "missing")
    return {
      kind: "IMAGE_MISSING",
      title: "建模镜像在本机不存在",
      detail: `镜像 ${imageId} 不存在，请重新构建并更新部署配置`,
    };
  if (inspection.state === "unavailable")
    return {
      kind: "DOCKER_UNAVAILABLE",
      title: "无法检查建模镜像",
      detail: `Docker 不可用，未能读取镜像 ${imageId} 的标签`,
    };
  const actual = inspection.labels[SOURCE_LABEL];
  if (actual === undefined)
    return {
      kind: "LABEL_MISSING",
      title: "建模镜像缺少源码摘要标签",
      detail: `镜像 ${imageId} 没有 ${SOURCE_LABEL} 标签，请用 tooling/blender/build-image.mjs 重新构建`,
    };
  if (actual !== expected)
    return {
      kind: "SOURCE_MISMATCH",
      title: "建模镜像与游戏声明的源码不一致",
      detail: `镜像 ${imageId} 的 ${SOURCE_LABEL} 为 ${actual}，游戏声明为 ${expected}，请重新构建镜像并更新部署配置`,
    };
  return null;
}
