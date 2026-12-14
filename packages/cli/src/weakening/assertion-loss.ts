export interface AssertionLossProof {
  baseFile: string;
  file: string;
  language: "js" | "py";
  identity: string;
  parameterized?: boolean;
  baseRegistration?: { startLine: number; endLine: number };
  registration?: { startLine: number; endLine: number };
}

export interface AssertionRemovalProof extends AssertionLossProof {
  removed: number;
  runners: ("vitest" | "jest" | "mocha")[];
  lines: { line: number; text: string }[];
  advisory?: boolean;
  unscreened?: boolean;
}
