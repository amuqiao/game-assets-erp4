// The host lists modules by their package entry; the package.json next to it is the single source of dependencies
// (ADR-0003 §2), which assembly compares with `defineModule.depends`.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AnyModuleDeclaration } from "@erp4/platform";
import type { HostModule } from "./assemble.ts";

interface PackageJson {
  readonly name: string;
  readonly dependencies?: Readonly<Record<string, string>>;
}

/** The package.json of the package that contains `file`. */
function packageJsonOf(file: string): PackageJson {
  let dir = dirname(file);
  for (;;) {
    try {
      return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as PackageJson;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`No package.json above ${file}`);
    dir = parent;
  }
}

/** A module with its package name and dependencies, read from the package that `specifier` resolves into. */
export function hostModule(module: AnyModuleDeclaration, specifier: string): HostModule {
  const pkg = packageJsonOf(fileURLToPath(import.meta.resolve(specifier)));
  return { module, packageName: pkg.name, packageDependencies: Object.keys(pkg.dependencies ?? {}) };
}
