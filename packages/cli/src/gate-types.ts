import type { GateTamperEvidence } from "./verdict.js";

export type GateFinding = GateTamperEvidence["findings"][number];

export interface GateSnapshot {
  files: ReadonlyMap<string, string>;
  paths: ReadonlySet<string>;
  unreadable: ReadonlySet<string>;
}

export interface GateComparison {
  base: GateSnapshot;
  candidate: GateSnapshot;
  changed: ReadonlySet<string>;
}

export interface ProtectedWorkflow {
  path: string;
  job: string;
  step: string;
}

export interface GatePolicy {
  version: 1;
  minimumThreshold: number;
  failOnWeakening: boolean;
  requireMutation: boolean;
  mode: "gate" | "advisory";
  workflows: ProtectedWorkflow[];
}
