// The file convention of a Job's temporary files and an exporter's output (ADR-0014 §6, ADR-0018 §3, ADR-0026 §5):
// a name is one segment — no `/` or `\`, not `.` or `..` and without `..`, no control characters, at most 128
// characters — unique within the Job, with an extension agreeing with the media type. ZIP entry paths follow the same
// segment rule. Games check their exporters with these functions in unit tests; the engine runs the same ones before
// writing anything and fails the Job with EXPORT_OUTPUT_INVALID.

/** Media types export files may have, with the extensions that agree with each (lower case, first is canonical). */
export const EXPORT_FILE_TYPES: Readonly<Record<string, readonly string[]>> = {
  "application/zip": ["zip"],
  "application/json": ["json"],
  "model/gltf-binary": ["glb"],
  "application/vnd.erp4.report+json": ["json"],
  "text/csv": ["csv"],
  "text/plain": ["txt"],
  "text/markdown": ["md"],
  "application/pdf": ["pdf"],
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/webp": ["webp"],
  "image/gif": ["gif"],
  "image/svg+xml": ["svg"],
  "audio/mpeg": ["mp3"],
  "audio/wav": ["wav"],
};

export const EXPORT_FILE_NAME_MAX = 128;

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what the rule refuses.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

/** The first rule one path segment breaks, or null when it is well formed. */
function segmentProblem(segment: string): string | null {
  if (segment === "") return "段为空";
  if (segment.includes("/") || segment.includes("\\")) return "文件名含 / 或 \\";
  if (segment === "." || segment.includes("..")) return "文件名不能是 . 或 .. 或含 ..";
  if (CONTROL.test(segment)) return "文件名含控制字符";
  if ([...segment].length > EXPORT_FILE_NAME_MAX) return `文件名超过 ${EXPORT_FILE_NAME_MAX} 个字符`;
  return null;
}

export interface ExportFileProblem {
  /** The file's index in the list. */
  readonly index: number;
  readonly name: string;
  readonly message: string;
}

/** Every file that breaks the convention, with the first rule it breaks; empty when all are well formed. */
export function exportFileProblems(
  files: readonly { readonly name: string; readonly media_type: string }[],
): ExportFileProblem[] {
  const seen = new Set<string>();
  const problems: ExportFileProblem[] = [];
  files.forEach((file, index) => {
    const message = fileProblem(file.name, file.media_type, seen);
    seen.add(file.name);
    if (message !== null) problems.push({ index, name: file.name, message });
  });
  return problems;
}

function fileProblem(name: string, mediaType: string, seen: ReadonlySet<string>): string | null {
  const segment = segmentProblem(name);
  if (segment !== null) return segment === "段为空" ? "文件名为空" : segment;
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return "文件名没有扩展名";
  const extensions = EXPORT_FILE_TYPES[mediaType];
  if (extensions === undefined) return `媒体类型 ${mediaType} 不在导出文件允许的列表中`;
  const extension = name.slice(dot + 1);
  if (!extensions.includes(extension.toLowerCase())) return `扩展名 .${extension} 与媒体类型 ${mediaType} 不一致`;
  if (seen.has(name)) return "文件名重复";
  return null;
}

/** The segments of a ZIP entry path that break the rule, as `第 n 段：…`; empty when the path is well formed. */
export function zipEntryProblems(path: string): string[] {
  return path.split("/").flatMap((segment, index) => {
    const problem = segmentProblem(segment);
    return problem === null ? [] : [`第 ${index + 1} 段：${problem}`];
  });
}
