// `Content-Disposition` of a Job's temporary file (ADR-0018 §2): `attachment` with an ASCII fallback `filename` and the
// UTF-8 name as RFC 8187 `filename*`, built by `content-disposition` (jshttp; RFC 6266 §4.3: clients that understand
// `filename*` prefer it). Names already passed the file convention (one segment, no control characters, ADR-0014 §6).
import { create } from "content-disposition";

export function attachmentDisposition(name: string): string {
  return create(name, { type: "attachment" });
}
