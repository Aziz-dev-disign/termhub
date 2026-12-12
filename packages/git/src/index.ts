export {
  createGitClient,
  REASON_CHANGES_UNEXPECTED,
  REASON_DIFF_UNEXPECTED,
  type CreateGitClientOptions,
  type GitClient,
  type GitEnvironment,
} from './client';
export type {
  ChangesScan,
  FileDiffResult,
  GitChangesClient,
  ReadChanges,
  ReadChangesOptions,
  ReadFileDiff,
  ReadFileDiffOptions,
  ResolveRevealPath,
  RevealPathResult,
  ScannedEntry,
} from './changes-contract';
export {
  readChanges,
  REASON_DENIED,
  REASON_UNEXPECTED_STATUS,
  REASON_UNSAFE_CHANGES_CONFIG,
} from './changes';
export {
  readFileDiff,
  REASON_NOT_REGULAR,
  REASON_OUTSIDE,
  REASON_UNEXPECTED_DIFF,
  REASON_UNREADABLE,
  type ReadFileDiffInternalOptions,
} from './diff';
export { NumstatParseError, numstatByPath, parseNumstatZ, type LineStat, type NumstatRecord } from './numstat';
export {
  buildAddedFileDiff,
  decodeUtf8,
  looksBinary,
  parseUnifiedPatch,
  PatchParseError,
  type ParsedPatch,
  type PatchLimits,
} from './patch';
export {
  configRegexpCommand,
  numstatCommand,
  patchCommand,
  preflightContext,
  safeDiffArgs,
  SHOW_TOPLEVEL_COMMAND,
  STATUS_COMMAND,
  type SafeGitContext,
} from './safe-args';
export { countLines, readUntrackedFile, statStamp, type ReadUntrackedOptions, type UntrackedRead } from './untracked';
export { checkParentInsideRoot, containedPath, resolveRevealPath } from './worktree-path';
export {
  diffDriverNeutralizationArgs,
  filterNeutralizationArgs,
  MAX_FILTER_DRIVERS,
  parseConfigSubsections,
  parseFilterDrivers,
  type ConfigSubsectionParse,
  type FilterDriverParse,
} from './filters';
export { buildGitEnv, gitBaseArgs, GIT_FIXED_ENV } from './environment';
export {
  APPLE_GIT_SHIM,
  GIT_PATH_ENV,
  REASON_CLT_MISSING,
  REASON_NOT_INSTALLED,
  REASON_OVERRIDE_INVALID,
  appleDeveloperGitAvailable,
  locateGit,
  type GitLocation,
  type LocateGitOptions,
} from './locate';
export {
  abbreviateOid,
  parsePorcelainEntries,
  parsePorcelainV2,
  PorcelainParseError,
  type PorcelainEntries,
  type PorcelainEntry,
  type PorcelainStatus,
} from './porcelain';
export { GIT_MAX_STDOUT, GIT_TIMEOUT_MS, runCommand, type RunOptions, type RunResult } from './runner';
export {
  GitSpawnError,
  REASON_UNSAFE_FILTERS,
  describeFailure,
  directoryState,
  isNotRepository,
  readGitStatus,
  type DirectoryState,
  type ReadGitStatusOptions,
} from './status';
