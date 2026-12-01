// ReportDocument (ADR-0023 §2, ADR-0040 §1.3): report content as fixed data blocks, rendered by fixed components.

type ReportTableColumn = { readonly key: string; readonly label: string } & (
  | { readonly format?: never; readonly tags?: never }
  | { readonly format: "TAG"; readonly tags: readonly string[] }
);

export type ReportBlock =
  | { readonly kind: "METRIC"; readonly label: string; readonly value: number | string; readonly unit?: string }
  | {
      readonly kind: "TABLE";
      readonly title?: string;
      readonly columns: readonly ReportTableColumn[];
      readonly rows: readonly Readonly<Record<string, unknown>>[];
    }
  | { readonly kind: "LIST"; readonly title?: string; readonly entries: readonly string[] }
  | { readonly kind: "SECTION"; readonly title: string; readonly blocks: readonly ReportBlock[] };

export interface ReportDocument {
  readonly blocks: readonly ReportBlock[];
}
