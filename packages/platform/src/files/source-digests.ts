// Digests of source trees (ADR-0029 §1 产物新鲜度): a build writes the digests of the sources it was built from next to
// its output; a process that serves the output recomputes them at start-up and refuses a stale build. Generic: it
// knows directories and files, not players.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

/** Directories never part of the sources. */
const SKIPPED = new Set(["node_modules", "dist"]);

/**
 * The sha256 (hex) of every file under `dirs` (relative to `base`; a missing directory has none), keyed by its
 * `/`-separated path relative to `base`, in path order. A symbolic link anywhere in the sources is refused: the digest
 * would not describe what the build read.
 */
export function sourceDigests(base: string, dirs: readonly string[]): Record<string, string> {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`Source digests: ${path} is a symbolic link`);
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name)) walk(path);
      } else if (entry.isFile()) files.push(path);
    }
  };
  for (const dir of dirs) {
    const root = join(base, dir);
    if (!existsSync(root)) continue;
    if (lstatSync(root).isSymbolicLink()) throw new Error(`Source digests: ${root} is a symbolic link`);
    walk(root);
  }
  const digests: Record<string, string> = {};
  for (const file of files.map((f) => relative(base, f).split(sep).join("/")).sort())
    digests[file] = createHash("sha256")
      .update(readFileSync(join(base, file)))
      .digest("hex");
  return digests;
}

/** Paths whose digest differs between `built` and `now` (added, removed or changed), sorted. */
export function changedSources(
  built: Readonly<Record<string, string>>,
  now: Readonly<Record<string, string>>,
): string[] {
  const paths = new Set([...Object.keys(built), ...Object.keys(now)]);
  return [...paths].filter((path) => built[path] !== now[path]).sort();
}
