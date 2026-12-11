import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  context,
  displayFindingTest,
  getInput,
  safeText,
  setFailed,
  summary
} from "./chunk-LWWZTNCG.js";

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
var MAX_MANIFEST_BYTES = 32 * 1024;
function deletionId(rule, file, test) {
  return createHash("sha256").update(`sniff.deletion/v1\0${rule}\0${file}\0${test ?? ""}`).digest("hex").slice(0, 16);
}
function waivableDeletions(verdict) {
  if (verdict.status !== "fail" || verdict.error) return null;
  const { killRate } = verdict.score;
  if (killRate !== null && killRate < verdict.threshold) return null;
  const census = verdict.census;
  if (!census || census.base.state !== "ok" || census.head.state !== "ok") return null;
  const tamper = verdict.gateTamper;
  if (tamper !== void 0 && (!Array.isArray(tamper?.findings) || tamper.findings.some((finding) => finding?.kind !== "advisory")))
    return null;
  if (verdict.weakening.some((finding) => UNVERIFIED_RULES.has(finding.rule))) return null;
  const blocking = verdict.weakening.filter((finding) => finding.severity === "error");
  const named = (tests, name) => tests.filter((test) => test.name === name).length;
  if (blocking.length === 0 || blocking.length > MAX_DELETIONS || blocking.some(
    (finding) => !DELETION_RULES.has(finding.rule) || finding.rule === "test_deleted" && (!finding.test || named(census.base.tests, finding.test) !== 1 || named(census.head.tests, finding.test) !== 0)
  ))
    return null;
  const deletions = blocking.map((finding) => ({
    id: deletionId(finding.rule, finding.file, finding.test),
    rule: finding.rule,
    file: finding.file,
    title: finding.test === null ? "(whole file)" : displayFindingTest(verdict, finding)
  }));
  return new Set(deletions.map((item) => item.id)).size === deletions.length ? deletions : null;
}
function deletionManifest(head, deletions) {
  return JSON.stringify({ version: 1, head: head.toLowerCase(), findings: deletions });
}
function parseManifest(text, head) {
  if (!SHA.test(head) || Buffer.byteLength(text) > MAX_MANIFEST_BYTES) return null;
  try {
    const value = JSON.parse(text);
    if (typeof value !== "object" || value === null) return null;
    const { version, head: bound, findings } = value;
    if (version !== 1 || bound !== head || !Array.isArray(findings) || findings.length > MAX_DELETIONS)
      return null;
    const valid = findings.every((item) => {
      const { id, rule, file, title, ...rest } = item ?? {};
      return Object.keys(rest).length === 0 && typeof id === "string" && ID.test(id) && typeof rule === "string" && DELETION_RULES.has(rule) && typeof file === "string" && file !== "" && typeof title === "string" && title !== "";
    });
    const ids = new Set(findings.map((item) => item.id));
    return valid && ids.size === findings.length ? findings : null;
  } catch {
    return null;
  }
}
function evaluateDeletions(check, analysisResult, count, manifest, head) {
  const findings = analysisResult === "success" ? parseManifest(manifest, head) : null;
  if (!findings || count !== String(findings.length)) {
    const reason = analysisResult === "success" ? "its deletion evidence is missing, malformed or not bound to this PR head" : `its result is ${safeText(analysisResult || "unknown")}`;
    return {
      pass: false,
      summary: check === "evidence" ? `Sniff deletion evidence failed: the Sniff analysis job did not complete with valid evidence, because ${reason}. Fix the analysis; this is not a test deletion and must not be bypassed.
` : `Sniff test deletions cannot list deletions because the Sniff analysis job did not complete with valid evidence (${reason}). This is not a deletion to accept; see Sniff deletion evidence.
`
    };
  }
  const short = head.slice(0, 7);
  if (check === "evidence") {
    return {
      pass: true,
      summary: `Sniff deletion evidence is complete for head \`${short}\`: ${findings.length} blocking test deletions.
`
    };
  }
  if (findings.length === 0) {
    return {
      pass: true,
      summary: `Sniff found no blocking test deletions at head \`${short}\`.
`
    };
  }
  return {
    pass: false,
    summary: [
      `### Sniff test deletions: ${findings.length} at head \`${short}\``,
      "",
      "| ID | Rule | File | Test |",
      "| --- | --- | --- | --- |",
      ...findings.map(
        (item) => `| \`${item.id}\` | ${item.rule} | ${safeText(item.file)} | ${safeText(item.title)} |`
      ),
      "",
      `A maintainer on this repository's Sniff bypass list can accept exactly these ${findings.length} deletions at head \`${short}\` by merging with bypass. Any new push re-runs this check. See docs/deletion-override.md.`,
      ""
    ].join("\n")
  };
}
async function runDeletionCheck(check) {
  const head = context.payload.pull_request?.head?.sha;
  const result = evaluateDeletions(
    check,
    getInput("analysis-result"),
    getInput("deletion-count"),
    getInput("deletion-findings"),
    typeof head === "string" ? head : ""
  );
  try {
    await summary.addRaw(result.summary).write();
  } catch {
  }
  if (!result.pass) {
    setFailed(
      check === "evidence" ? "Sniff analysis did not complete with valid deletion evidence." : "Sniff test deletions need a maintainer's bypass or a fix."
    );
  }
}

export {
  MAX_DELETIONS,
  MAX_MANIFEST_BYTES,
  deletionId,
  waivableDeletions,
  deletionManifest,
  evaluateDeletions,
  runDeletionCheck
};
