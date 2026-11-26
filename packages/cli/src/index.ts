export { type CheckOptions, DEFAULT_BASE, runCheck } from "./check.js";
export { type Classification, createClassifier, DEFAULT_TEST_GLOBS } from "./classify.js";
export { type ChangedFile, computeDiff, type Diff, GitError, type LineRange } from "./diff.js";
export * from "./verdict.js";
export { VERSION } from "./version.js";
