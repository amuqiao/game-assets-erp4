import { Templates } from "@rjsf/antd";
import { deepEquals, type ObjectFieldTemplateProps } from "@rjsf/utils";
import { useState } from "react";
import { CreativeObjectTemplate, isCreativeForm } from "./params-form-creative-layout.tsx";
import { asSchema, isTuning } from "./schema-ui.ts";

/** 只调整根字段分组，两组继续使用 antd 的对象模板。 */
export function TuningTemplate(props: ObjectFieldTemplateProps) {
  const { errorSchema, fieldPathId, formData, properties, schema } = props;
  const tuning =
    fieldPathId.path.length === 0 ? properties.filter(({ name }) => isTuning(schema.properties?.[name])) : [];
  const [expanded, setExpanded] = useState(() =>
    tuning.some(({ name }) => {
      const value = formData?.[name];
      return value !== undefined && !deepEquals(value, asSchema(schema.properties?.[name])?.default);
    }),
  );
  const hasErrors = tuning.some(({ name }) => Object.hasOwn(errorSchema ?? {}, name));
  const { ObjectFieldTemplate } = Templates;
  if (!ObjectFieldTemplate) throw new Error("RJSF antd object template is unavailable");
  if (isCreativeForm(props)) return <CreativeObjectTemplate {...props} />;
  if (schema["x-layout"] === "range")
    return (
      <fieldset style={{ border: 0, padding: 0, marginBlockEnd: 8, minWidth: 0 }}>
        <legend style={{ fontWeight: 500 }}>{props.title}</legend>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", columnGap: 16 }}>
          {properties.map(({ name, content }) => (
            <div key={name}>{content}</div>
          ))}
        </div>
      </fieldset>
    );
  if (tuning.length === 0) return <ObjectFieldTemplate {...props} />;
  return (
    <>
      <ObjectFieldTemplate
        {...props}
        properties={properties.filter(({ name }) => !isTuning(schema.properties?.[name]))}
      />
      <details
        className="erp4-params-tuning"
        open={expanded || hasErrors}
        onToggle={(event) => setExpanded(event.currentTarget.open)}
      >
        <summary>调参</summary>
        <ObjectFieldTemplate
          {...props}
          fieldPathId={{ ...fieldPathId, $id: `${fieldPathId.$id}_tuning` }}
          title=""
          optionalDataControl={undefined}
          properties={tuning}
        />
      </details>
    </>
  );
}
