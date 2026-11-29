// `Content-Disposition` of a Job's temporary file (ADR-0018 §2): `attachment` with an ASCII fallback `filename` and the
// UTF-8 name as RFC 5987 / RFC 8187 `filename*` (RFC 6266 §4.3: clients that understand `filename*` prefer it).
// Names already passed the file convention (one segment, no control characters, ADR-0014 §6).

/** RFC 8187 `attr-char` keeps ALPHA / DIGIT / "!#$&+-.^_`|~"; everything else is percent-encoded from UTF-8. */
function extValue(name: string): string {
  return encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** The quoted-string fallback: printable ASCII only, without `"` and `\` (anything else becomes `_`). */
function asciiFallback(name: string): string {
  return name.replace(/[^\x20-\x7e]|["\\]/g, "_");
}

export function attachmentDisposition(name: string): string {
  return `attachment; filename="${asciiFallback(name)}"; filename*=UTF-8''${extValue(name)}`;
}
