import { createClassifier } from "../../src/classify.js";
import { computeDiff, type DiffOptions } from "../../src/diff.js";
import { buildVerdict } from "../../src/verdict.js";
import { jsWeakening } from "../../src/weakening/js.js";

export function checkStaticJs(options: DiffOptions) {
  const diff = computeDiff(options);
  const weakening = jsWeakening(diff, createClassifier(), options.head === undefined);
  return buildVerdict({ base: diff.base, head: diff.head, weakening, durationMs: 0 });
}
