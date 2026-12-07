// Types for stage-lib.mjs (consumed by tests/unit/packaging-stage.test.ts).
export declare function findRuntimePackages(source: string): string[];
export declare function packageNameOf(specifier: string): string | null;
export declare function runtimeDependenciesOf(pkg: {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}): string[];
