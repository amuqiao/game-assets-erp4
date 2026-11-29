// The last delivered milestone (ADR-0006 §3, ADR-0041 §5): endpoints of ADR-0040 up to it must be in the OpenAPI
// document, later ones must not. Moved forward when a milestone's contract is written (M2: on the `m2` branch, before
// its handlers are implemented).
export const CONTRACT_MILESTONE = "M2" as const;
