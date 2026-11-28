// The opaque transaction handle (ADR-0016 §2): use cases and repositories receive it and pass it on. Only entry points
// open one (`Database.transaction`); only module infrastructure and the Job engine look inside (`connOf`).
declare const txBrand: unique symbol;

export interface Tx {
  readonly [txBrand]: true;
}
