export interface AssertionLossProof {
  baseFile: string;
  file: string;
  language: "js" | "py";
  identity: string;
  parameterized?: boolean;
  baseRegistration?: { startLine: number; endLine: number };
  registration?: { startLine: number; endLine: number };
  loosened?: { baseLine: number; line: number; testLine: number };
}
