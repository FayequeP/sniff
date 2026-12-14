import type { RunBudget } from "../budget.js";
import type { Equivalence } from "./script.js";

export type CensusRunner = "vitest" | "jest" | "mocha" | "pytest";
type WireRunner = Exclude<CensusRunner, "mocha">;

export interface CensusCase<Runner extends CensusRunner = WireRunner> {
  file: string;
  name: string;
  identity?: string;
  runner?: Runner;
  status: "passed" | "failed" | "skipped" | "todo";
  assertions: number | null;
  line: number | null;
}

export interface FocusedCase<Runner extends CensusRunner = WireRunner> {
  file: string;
  name: string | null;
  identity?: string;
  runner?: Runner;
  line: number | null;
}

export interface CensusRun<Runner extends CensusRunner = WireRunner> {
  tests: CensusCase<Runner>[];
  focused: FocusedCase<Runner>[];
  state: "ok" | "failed" | "unverified";
  reason: string | null;
  unverified?: string[];
  controls?: CensusCase<Runner>[];
}

export type AnyCensusCase = CensusCase<CensusRunner>;
export type AnyCensusRun = CensusRun<CensusRunner>;

export interface CensusRequest {
  root: string;
  cwd: string;
  files: readonly string[];
  originRoot?: string;
  budget?: RunBudget;
  equivalence?: Equivalence;
  controls?: readonly string[];
}
