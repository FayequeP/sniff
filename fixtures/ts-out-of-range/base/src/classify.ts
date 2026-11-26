export type Grade = "low" | "high";

export function classify(score: number): Grade {
  return score >= 80 ? "high" : "low";
}
