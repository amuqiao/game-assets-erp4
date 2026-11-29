// Public contract of the items module (pure declarations): the shared item schemas other modules' routes reuse.
// The items service (creating items, `lockAlive`, item queries for other modules) arrives with M2 step 2.

export const ITEMS_MODULE_ID = "items";

export {
  AttributeValue,
  Condition,
  ItemQuery,
  ItemRow,
  ItemSummary,
  itemFilters,
  SortOrder,
} from "./schemas.ts";
