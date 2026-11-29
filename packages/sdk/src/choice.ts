// A parameter enum with Chinese titles (ADR-0011, ADR-0033): each value is a literal carrying its title, published as
// `{ type: "string", oneOf: [{ const, title }] }` so the workbench shows the titles. `oneOf` (an exclusive union, which
// literals are) rather than `anyOf`: rjsf then leaves an optional field empty instead of filling in the first value
// (`constAsDefaults: "skipOneOf"`, ADR-0004). The top-level `type` is what lets rjsf render the options as one select.
// A plain `z.enum` has no place for titles; assembly rejects one in Job parameters.
import { z } from "zod";

/** `choice({ CALM: "平静", BRIGHT: "明快" })`: one of the keys, each titled by its value. */
export function choice<const T extends Readonly<Record<string, string>>>(
  titles: T,
): z.ZodXor<[z.ZodLiteral<keyof T & string>, ...z.ZodLiteral<keyof T & string>[]]> {
  const entries = Object.entries(titles);
  if (entries.length === 0) throw new Error("choice() needs at least one value");
  const literals = entries.map(([value, title]) => z.literal(value as keyof T & string).meta({ title }));
  return z
    .xor(literals as [z.ZodLiteral<keyof T & string>, ...z.ZodLiteral<keyof T & string>[]])
    .meta({ type: "string" });
}
