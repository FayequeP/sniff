import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  getInput,
  safeText,
  setFailed,
  summary
} from "./chunk-7C4LA67W.js";

// src/deletions.ts
import { createHash } from "node:crypto";
var DELETION_RULES = /* @__PURE__ */ new Set(["test_deleted", "test_file_deleted"]);
var UNVERIFIED_RULES = /* @__PURE__ */ new Set([
  "census_unverified",
  "weakening_unverified",
  "test_parse_failed"
]);
var SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
var ID = /^[0-9a-f]{16}$/;
var MAX_DELETIONS = 100;
function deletionId(rule, file, test) {
  return createHash("sha256").update(`sniff.deletion/v1\0${rule}\0${file}\0${test ?? ""}`).digest("hex").slice(0, 16);
}
function waivableDeletions(verdict) {
  if (verdict.status !== "fail" || verdict.error) return null;
  const { killRate } = verdict.score;
  if (killRate !== null && killRate < verdict.threshold) return null;
  if (!verdict.census || verdict.census.base.state !== "ok" || verdict.census.head.state !== "ok")
    return null;
  const tamper = verdict.gateTamper;
  if (tamper !== void 0 && (!Array.isArray(tamper?.findings) || tamper.findings.some((finding) => finding?.kind !== "advisory")))
    return null;
  if (verdict.weakening.some((finding) => UNVERIFIED_RULES.has(finding.rule))) return null;
  const blocking = verdict.weakening.filter((finding) => finding.severity === "error");
  if (blocking.length === 0 || blocking.length > MAX_DELETIONS || blocking.some(
    (finding) => !DELETION_RULES.has(finding.rule) || finding.rule === "test_deleted" && !finding.test
  ))
    return null;
  const deletions = blocking.map(({ rule, file, test }) => ({
    id: deletionId(rule, file, test),
    rule,
    file,
    test
  }));
  return new Set(deletions.map((item) => item.id)).size === deletions.length ? deletions : null;
}
function parseFindings(text) {
  try {
    const value = JSON.parse(text);
    if (typeof value !== "object" || value === null) return null;
    const { version, head, findings } = value;
    if (version !== 1 || typeof head !== "string" || !SHA.test(head) || !Array.isArray(findings) || findings.length > MAX_DELETIONS)
      return null;
    const valid = findings.every((item) => {
      const { id, rule, file, test } = item ?? {};
      return typeof id === "string" && ID.test(id) && typeof rule === "string" && DELETION_RULES.has(rule) && typeof file === "string" && file !== "" && (test === null || typeof test === "string");
    });
    const ids = new Set(findings.map((item) => item.id));
    return valid && ids.size === findings.length ? { head, findings } : null;
  } catch {
    return null;
  }
}
function evaluateDeletionGate(analysisResult, count, findingsJson) {
  if (analysisResult !== "success") {
    return {
      pass: false,
      summary: `Sniff test deletions failed because the Sniff analysis job result is ${safeText(analysisResult || "unknown")}. Fix Sniff analysis first.
`
    };
  }
  const parsed = parseFindings(findingsJson);
  if (!parsed || count !== String(parsed.findings.length)) {
    return {
      pass: false,
      summary: "Sniff test deletions failed because the analysis job's deletion outputs are missing or malformed. Set `deletions: separate` on the Sniff step and pass its `deletion-count` and `deletion-findings` outputs.\n"
    };
  }
  const { head, findings } = parsed;
  if (findings.length === 0) {
    return {
      pass: true,
      summary: `Sniff found no blocking test deletions at head \`${head.slice(0, 7)}\`.
`
    };
  }
  const rows = findings.map(
    (item) => `| \`${item.id}\` | ${item.rule} | ${safeText(item.file)} | ${item.test === null ? "(whole file)" : safeText(item.test)} |`
  );
  return {
    pass: false,
    summary: [
      `### Sniff test deletions: ${findings.length} at head \`${head.slice(0, 7)}\``,
      "",
      "| ID | Rule | File | Test |",
      "| --- | --- | --- | --- |",
      ...rows,
      "",
      `A maintainer on this repository's Sniff bypass list can accept exactly these ${findings.length} deletions at head \`${head.slice(0, 7)}\` by merging with bypass. Any new push re-runs this check. See docs/deletion-override.md.`,
      ""
    ].join("\n")
  };
}
async function runDeletionGate() {
  const result = evaluateDeletionGate(
    getInput("analysis-result"),
    getInput("deletion-count"),
    getInput("deletion-findings")
  );
  try {
    await summary.addRaw(result.summary).write();
  } catch {
  }
  if (!result.pass) setFailed("Sniff test deletions need a maintainer's bypass or a fix.");
}

export {
  MAX_DELETIONS,
  deletionId,
  waivableDeletions,
  evaluateDeletionGate,
  runDeletionGate
};
