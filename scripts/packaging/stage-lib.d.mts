// Types for stage-lib.mjs (consumed by tests/unit/packaging-stage.test.ts).
export declare function findRuntimePackages(source: string): string[];
export declare function packageNameOf(specifier: string): string | null;
export declare function runtimeDependenciesOf(pkg: {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}): string[];
export declare const BUILD_ARCHS: readonly ['arm64', 'x64'];
export declare function parseBuildArch(value: string): 'arm64' | 'x64';
export declare function foreignPrebuilds(prebuildFiles: string[], arch: 'arm64' | 'x64', platform?: 'darwin' | 'win32' | 'linux'): string[];
export declare const BUILD_PLATFORMS: readonly ['darwin', 'win32', 'linux'];
export declare function parseBuildPlatform(value: string): 'darwin' | 'win32' | 'linux';
