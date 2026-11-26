export type Grade = "low" | "medium" | "high";

export function classify(score: number): Grade {
  if (score < 0 || score > 100) {
    throw new RangeError("score must be between 0 and 100");
  }
  if (score >= 80) return "high";
  if (score >= 50) return "medium";
  return "low";
}
