import type { RunBudget } from "../budget.js";
import type { CensusRequest, CensusRun } from "../census/types.js";
import type { Role } from "../classify.js";
import type { ChangedFile } from "../diff.js";
import type { EngineResult } from "../engines/mutmut.js";
import type { WeakeningFinding } from "../verdict.js";
import type { LooseningFact } from "../weakening/loosening.js";
import type { Workspace } from "../workspace.js";

export type AdapterLanguage = "rust" | "jvm";
export type AdapterRunner = "nextest" | "junit";

export interface TestFacts {
  name: string;
  line: number;
  hash: string;
  assertions: number;
  skips: string[];
  conditions?: string[];
  expectsPanic?: boolean;
  params: { group: string; rows: { key: string; skips: string[] }[] | null }[];
  patterns: LooseningFact[];
}

export interface AdapterMutation {
  root: string;
  cwd: string;
  files: readonly ChangedFile[];
  concurrency?: number;
  budget?: RunBudget;
}

export interface LanguageAdapter {
  id: AdapterLanguage;
  runner: AdapterRunner;
  engine?: string;
  extensions: readonly string[];
  classify(path: string): Role | undefined;
  isRunnerConfig(path: string): boolean;
  runnerConfigChanged?(path: string, base: string | null, head: string | null): boolean;
  findProject(at: Workspace, file: string): { cwd: string } | string;
  census(request: CensusRequest): CensusRun<AdapterRunner>;
  scan(
    files: readonly { path: string; source: string }[],
    budget?: RunBudget,
  ): (TestFacts[] | string)[];
  config?: {
    matches(path: string): boolean;
    findings(path: string, base: string | null, head: string | null): WeakeningFinding[];
  };
  mutate?(options: AdapterMutation): EngineResult;
}
