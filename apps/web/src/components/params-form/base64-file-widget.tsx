import { getWidget, type WidgetProps } from "@rjsf/utils";
import { useState } from "react";

/** 复用 RJSF 文件选择与读取，只把 data URL 外壳转换成合同声明的 base64 正文。 */
export function Base64FileWidget(props: WidgetProps) {
  const FileWidget = getWidget(props.schema, "file", props.registry.widgets);
  const media = String(props.schema.contentMediaType);
  const zip = media === "application/zip";
  const [upload, setUpload] = useState<{ bytes: string; name: string }>();
  const name = upload && upload.bytes === props.value ? upload.name : zip ? "source.zip" : "source.png";
  const value =
    typeof props.value === "string" && props.value.length > 0
      ? `data:${media};name=${encodeURIComponent(name)};base64,${props.value}`
      : undefined;
  return (
    <FileWidget
      {...props}
      value={value}
      options={{ ...props.options, accept: zip ? ".zip,application/zip" : media, filePreview: !zip }}
      onChange={(next) => {
        if (next === undefined || next === null) {
          setUpload(undefined);
          props.onChange(undefined);
          return;
        }
        if (typeof next !== "string" || !next.includes(";base64,"))
          throw new Error("File widget returned an invalid data URL");
        const bytes = next.slice(next.indexOf(",") + 1);
        const filename = /;name=([^;]+);base64,/.exec(next)?.[1];
        if (filename) setUpload({ bytes, name: decodeURIComponent(filename).replace(/[^\p{L}\p{N}. _()-]/gu, "_") });
        props.onChange(bytes);
      }}
    />
  );
}
