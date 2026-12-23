import { getWidget, type WidgetProps } from "@rjsf/utils";

/** 复用 RJSF 文件选择与读取，只把 data URL 外壳转换成合同声明的 base64 正文。 */
export function Base64FileWidget(props: WidgetProps) {
  const FileWidget = getWidget(props.schema, "file", props.registry.widgets);
  const media = String(props.schema.contentMediaType);
  const value =
    typeof props.value === "string" && props.value.length > 0
      ? `data:${media};name=source.png;base64,${props.value}`
      : undefined;
  return (
    <FileWidget
      {...props}
      value={value}
      options={{ ...props.options, accept: media, filePreview: true }}
      onChange={(next) => {
        if (next === undefined || next === null) {
          props.onChange(undefined);
          return;
        }
        if (typeof next !== "string" || !next.includes(";base64,"))
          throw new Error("File widget returned an invalid data URL");
        props.onChange(next.slice(next.indexOf(",") + 1));
      }}
    />
  );
}
