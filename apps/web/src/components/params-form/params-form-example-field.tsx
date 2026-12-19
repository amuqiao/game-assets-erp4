import { QuestionCircleOutlined } from "@ant-design/icons";
import { Templates } from "@rjsf/antd";
import { descriptionId, type FieldTemplateProps } from "@rjsf/utils";
import { Button, Tooltip } from "antd";
import { textExample } from "./schema-ui.ts";

/** 标签和帮助并排，控件与校验沿用原生模板；独立按钮保持输入框的读屏名称。 */
export function ExampleFieldTemplate(props: FieldTemplateProps) {
  const { FieldTemplate } = Templates;
  if (!FieldTemplate) throw new Error("RJSF antd field template is unavailable");
  if (textExample(props.schema) === undefined || !props.rawDescription || !props.displayLabel || props.hidden)
    return <FieldTemplate {...props} />;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 4, paddingBottom: 8 }}>
        {props.required && (
          <span aria-hidden="true" style={{ color: "var(--ant-color-error)" }}>
            *
          </span>
        )}
        <label htmlFor={props.id}>{props.label}</label>
        <Tooltip title={props.rawDescription} trigger={["hover", "focus"]}>
          <Button
            type="text"
            htmlType="button"
            size="small"
            icon={<QuestionCircleOutlined />}
            aria-label={`${props.label}填写说明`}
            onClick={(event) => event.currentTarget.focus()}
          />
        </Tooltip>
      </div>
      <span id={descriptionId(props.id)} hidden>
        {props.rawDescription}
      </span>
      <FieldTemplate {...props} displayLabel={false} rawDescription="" />
    </div>
  );
}
