import type { RunBudget } from "../budget.js";

export interface CensusCase {
  file: string;
  name: string;
  identity?: string;
  runner?: "vitest" | "jest" | "pytest";
  status: "passed" | "failed" | "skipped" | "todo";
  assertions: number | null;
  line: number | null;
}

export interface FocusedCase {
  file: string;
  name: string | null;
  identity?: string;
  runner?: "vitest" | "jest" | "pytest";
  line: number | null;
}

export interface CensusRun {
  tests: CensusCase[];
  focused: FocusedCase[];
  state: "ok" | "failed" | "unverified";
  reason: string | null;
  unverified?: string[];
}

export interface CensusRequest {
  root: string;
  cwd: string;
  files: readonly string[];
  originRoot?: string;
  budget?: RunBudget;
}
