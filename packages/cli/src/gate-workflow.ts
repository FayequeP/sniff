import { isAlias, isMap, isPair, isScalar, isSeq, parseAllDocuments, visit } from "yaml";
import type { GateComparison, GateFinding, GatePolicy, ProtectedWorkflow } from "./gate-types.js";

type Mapping = Map<string, unknown>;
type Located = {
  job: Mapping;
  step: Mapping;
  steps: unknown[];
  index: number;
};
type Location =
  | { kind: "found"; value: Located }
  | { kind: "missing-job" }
  | { kind: "missing-step" }
  | { kind: "unknown" };
type Settings = {
  threshold: number;
  failOnWeakening: boolean;
  mode: "gate" | "advisory";
  separateDeletions: boolean;
  jobContinue: boolean;
  stepContinue: boolean;
  jobIf: boolean;
  stepIf: boolean;
};

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const SNIFF_ACTION = /^fayequep\/sniff@([A-Za-z0-9_][A-Za-z0-9._/+-]*)$/i;
const REMOTE_ACTION = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@([A-Za-z0-9_][A-Za-z0-9._/+-]*)$/;
const REMOTE_STEP =
  /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*@([A-Za-z0-9_][A-Za-z0-9._/+-]*)$/;
const WORKFLOW_PATH = /^\.github\/workflows\/[^/\0]+\.ya?ml$/;
const INPUTS = new Set(["operation", "threshold", "fail-on-weakening", "mode", "deletions"]);
const EVENTS = new Set([
  "push",
  "pull_request",
  "pull_request_target",
  "merge_group",
  "workflow_dispatch",
  "workflow_call",
]);
const ROOT_KEYS = new Set(["name", "run-name", "on", "jobs", "env", "permissions"]);
const JOB_KEYS = new Set([
  "name",
  "runs-on",
  "steps",
  "if",
  "continue-on-error",
  "env",
  "permissions",
]);
const STEP_KEYS = new Set([
  "id",
  "name",
  "uses",
  "run",
  "with",
  "if",
  "continue-on-error",
  "env",
  "shell",
  "working-directory",
  "timeout-minutes",
]);
const PERMISSION_SCOPES = new Set([
  "actions",
  "artifact-metadata",
  "attestations",
  "checks",
  "code-quality",
  "contents",
  "copilot-requests",
  "deployments",
  "discussions",
  "id-token",
  "issues",
  "packages",
  "pages",
  "pull-requests",
  "security-events",
  "statuses",
  "vulnerability-alerts",
]);

function mapping(value: unknown): value is Mapping {
  return value instanceof Map;
}

function supportedKeys(value: Mapping, keys: Set<string>): boolean {
  return [...value.keys()].every((key) => keys.has(key));
}

function validEnvironment(value: unknown): boolean {
  return (
    value === undefined ||
    (mapping(value) &&
      [...value.values()].every(
        (item) => item !== null && ["string", "number", "boolean"].includes(typeof item),
      ))
  );
}

function validPermissions(value: unknown): boolean {
  return (
    value === undefined ||
    value === "read-all" ||
    value === "write-all" ||
    (mapping(value) &&
      [...value].every(
        ([scope, item]) =>
          PERMISSION_SCOPES.has(scope) &&
          (item === "read" || item === "write" || item === "none") &&
          (scope !== "id-token" || item !== "read") &&
          (scope !== "copilot-requests" || item !== "read") &&
          (scope !== "vulnerability-alerts" || item !== "write"),
      ))
  );
}

function runnerLabels(value: unknown): boolean {
  return (
    (typeof value === "string" && value.trim().length > 0) ||
    (Array.isArray(value) &&
      value.length > 0 &&
      value.every((label: unknown) => typeof label === "string" && label.trim().length > 0))
  );
}

function runner(value: unknown): boolean {
  if (runnerLabels(value)) return true;
  if (!mapping(value) || value.size === 0) return false;
  return [...value].every(
    ([key, item]) =>
      (key === "group" && typeof item === "string" && item.trim().length > 0) ||
      (key === "labels" && runnerLabels(item)),
  );
}

function parseWorkflow(text: string): Mapping | undefined {
  try {
    const documents = parseAllDocuments(text, { strict: true, uniqueKeys: true });
    const document = documents[0];
    if (
      documents.length !== 1 ||
      !document ||
      document.errors.length > 0 ||
      document.warnings.length > 0 ||
      document.directives?.yaml.version !== "1.2"
    ) {
      return undefined;
    }
    let unsupported = false;
    visit(document, (_, node) => {
      if (isAlias(node)) unsupported = true;
      if (isPair(node)) {
        if (!isScalar(node.key) || typeof node.key.value !== "string" || node.key.value === "<<") {
          unsupported = true;
        }
      }
      if (isScalar(node) || isMap(node) || isSeq(node)) {
        if (node.anchor || node.tag) unsupported = true;
        if (isScalar(node)) {
          const value: unknown = node.value;
          if (
            (typeof value === "string" && value.includes("${{")) ||
            (typeof value === "number" && !Number.isFinite(value)) ||
            (value !== null && !["string", "number", "boolean"].includes(typeof value))
          ) {
            unsupported = true;
          }
        }
      }
      if (unsupported) return visit.BREAK;
    });
    if (unsupported) return undefined;
    const value: unknown = document.toJS({ mapAsMap: true, maxAliasCount: 0 });
    return mapping(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function locate(root: Mapping, selected: ProtectedWorkflow): Location {
  if (
    !supportedKeys(root, ROOT_KEYS) ||
    (root.has("name") && typeof root.get("name") !== "string") ||
    (root.has("run-name") && typeof root.get("run-name") !== "string") ||
    !validEnvironment(root.get("env")) ||
    !validPermissions(root.get("permissions"))
  ) {
    return { kind: "unknown" };
  }
  const trigger = root.get("on");
  if (
    !(
      (typeof trigger === "string" && EVENTS.has(trigger)) ||
      (Array.isArray(trigger) &&
        trigger.length > 0 &&
        trigger.every((value: unknown) => typeof value === "string" && EVENTS.has(value))) ||
      (mapping(trigger) &&
        trigger.size > 0 &&
        [...trigger].every(
          ([event, value]) =>
            EVENTS.has(event) && (value === null || (mapping(value) && value.size === 0)),
        ))
    )
  ) {
    return { kind: "unknown" };
  }
  const jobs = root.get("jobs");
  if (!mapping(jobs) || jobs.size === 0) return { kind: "unknown" };
  const jobIds = new Set<string>();
  for (const [id, value] of jobs) {
    const key = id.toLowerCase();
    if (
      !IDENTIFIER.test(id) ||
      jobIds.has(key) ||
      !mapping(value) ||
      !supportedKeys(value, JOB_KEYS) ||
      (value.has("name") && typeof value.get("name") !== "string") ||
      !validEnvironment(value.get("env")) ||
      !validPermissions(value.get("permissions"))
    ) {
      return { kind: "unknown" };
    }
    jobIds.add(key);
    if (
      condition(value.get("if")) === undefined ||
      continueOnError(value.get("continue-on-error")) === undefined
    ) {
      return { kind: "unknown" };
    }
    if (value.has("uses")) {
      return { kind: "unknown" };
    }
    if (!runner(value.get("runs-on"))) return { kind: "unknown" };
    const jobSteps = value.get("steps");
    if (!Array.isArray(jobSteps) || jobSteps.length === 0) return { kind: "unknown" };
    const stepIds = new Set<string>();
    for (const item of jobSteps) {
      if (
        !mapping(item) ||
        !supportedKeys(item, STEP_KEYS) ||
        (item.has("name") && typeof item.get("name") !== "string") ||
        !validEnvironment(item.get("env"))
      ) {
        return { kind: "unknown" };
      }
      const uses = item.get("uses");
      const run = item.get("run");
      const ref = typeof uses === "string" ? REMOTE_STEP.exec(uses)?.[1] : undefined;
      if (
        (uses !== undefined &&
          (!ref ||
            !validRef(ref) ||
            (typeof uses === "string" &&
              uses
                .split("@")[0]
                ?.split("/")
                .some((part) => part === "." || part === "..")))) ||
        (run !== undefined && (typeof run !== "string" || run.trim().length === 0)) ||
        (uses !== undefined && run !== undefined) ||
        (uses === undefined && run === undefined) ||
        (run !== undefined && item.has("with")) ||
        (uses !== undefined && (item.has("shell") || item.has("working-directory"))) ||
        (item.has("shell") && typeof item.get("shell") !== "string") ||
        (item.has("working-directory") && typeof item.get("working-directory") !== "string") ||
        (item.has("timeout-minutes") &&
          (!Number.isInteger(item.get("timeout-minutes")) ||
            Number(item.get("timeout-minutes")) < 1)) ||
        condition(item.get("if")) === undefined ||
        continueOnError(item.get("continue-on-error")) === undefined ||
        !inputs(item)
      ) {
        return { kind: "unknown" };
      }
      if (item.has("id")) {
        const stepId = item.get("id");
        if (
          typeof stepId !== "string" ||
          !IDENTIFIER.test(stepId) ||
          stepIds.has(stepId.toLowerCase())
        ) {
          return { kind: "unknown" };
        }
        stepIds.add(stepId.toLowerCase());
      }
    }
  }
  if (!jobs.has(selected.job)) {
    return jobIds.has(selected.job.toLowerCase()) ? { kind: "unknown" } : { kind: "missing-job" };
  }
  const job = jobs.get(selected.job);
  if (!mapping(job) || job.has("uses")) return { kind: "unknown" };
  const steps = job.get("steps");
  if (!Array.isArray(steps)) return { kind: "unknown" };
  const ids = new Set<string>();
  let index = -1;
  for (const [position, item] of steps.entries()) {
    if (!mapping(item)) return { kind: "unknown" };
    if (!item.has("id")) continue;
    const id = item.get("id");
    if (typeof id !== "string" || !IDENTIFIER.test(id) || ids.has(id.toLowerCase())) {
      return { kind: "unknown" };
    }
    ids.add(id.toLowerCase());
    if (id === selected.step) index = position;
  }
  if (index < 0) {
    return ids.has(selected.step.toLowerCase()) ? { kind: "unknown" } : { kind: "missing-step" };
  }
  const step = steps[index];
  return mapping(step)
    ? { kind: "found", value: { job, step, steps, index } }
    : { kind: "unknown" };
}

function actionRef(step: Mapping): string | undefined {
  const uses = step.get("uses");
  if (typeof uses !== "string") return undefined;
  const ref = SNIFF_ACTION.exec(uses)?.[1];
  return ref && validRef(ref) ? ref : undefined;
}

function validRef(ref: string): boolean {
  return (
    !ref.includes("..") &&
    !ref.includes("//") &&
    !ref.endsWith("/") &&
    !ref.endsWith(".") &&
    ref.split("/").every((part) => !part.startsWith(".") && !part.endsWith(".lock"))
  );
}

function inputs(step: Mapping): Map<string, unknown> | undefined {
  if (!step.has("with")) return new Map();
  const values = step.get("with");
  if (!mapping(values)) return undefined;
  const result = new Map<string, unknown>();
  for (const [key, value] of values) {
    const normalized = key.toLowerCase();
    if (
      result.has(normalized) ||
      value === null ||
      !["string", "number", "boolean"].includes(typeof value)
    ) {
      return undefined;
    }
    result.set(normalized, value);
  }
  return result;
}

function inputText(value: unknown): string | undefined {
  if (value === undefined) return "";
  if (!["string", "number", "boolean"].includes(typeof value)) return undefined;
  return String(value).trim();
}

function condition(value: unknown): boolean | undefined {
  if (value === undefined || value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return undefined;
}

function continueOnError(value: unknown): boolean | undefined {
  if (value === undefined || value === false) return false;
  if (value === true) return true;
  return undefined;
}

function settings(location: Located): Settings | undefined {
  const values = inputs(location.step);
  if (!values) return undefined;
  const operation = inputText(values.get("operation"));
  if (operation !== "" && operation !== "analysis") return undefined;
  const thresholdText = inputText(values.get("threshold"));
  const failText = inputText(values.get("fail-on-weakening"));
  const modeText = inputText(values.get("mode"));
  const deletionsText = inputText(values.get("deletions"));
  if (
    thresholdText === undefined ||
    failText === undefined ||
    modeText === undefined ||
    deletionsText === undefined
  )
    return undefined;
  const deletions = deletionsText || "inline";
  const threshold = thresholdText === "" ? 0.8 : Number(thresholdText);
  const fail = failText || "true";
  const mode = modeText || "gate";
  const jobContinue = continueOnError(location.job.get("continue-on-error"));
  const stepContinue = continueOnError(location.step.get("continue-on-error"));
  const jobIf = condition(location.job.get("if"));
  const stepIf = condition(location.step.get("if"));
  if (
    !Number.isFinite(threshold) ||
    threshold < 0 ||
    threshold > 1 ||
    !["true", "false"].includes(fail) ||
    (mode !== "gate" && mode !== "advisory") ||
    (deletions !== "inline" && deletions !== "separate") ||
    jobContinue === undefined ||
    stepContinue === undefined ||
    jobIf === undefined ||
    stepIf === undefined
  ) {
    return undefined;
  }
  return {
    threshold,
    failOnWeakening: fail === "true",
    mode,
    separateDeletions: deletions === "separate",
    jobContinue,
    stepContinue,
    jobIf,
    stepIf,
  };
}

function canonical(value: unknown): unknown {
  if (mapping(value)) {
    return Object.fromEntries(
      [...value.entries()]
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, canonical(item)]),
    );
  }
  return Array.isArray(value) ? value.map(canonical) : value;
}

function comparable(
  root: Mapping,
  selected: ProtectedWorkflow,
  omit: "job" | "step" | "settings" | "uses",
): string | undefined {
  const copy = structuredClone(root);
  const jobs = copy.get("jobs");
  if (!mapping(jobs)) return undefined;
  if (omit === "job") {
    jobs.delete(selected.job);
  } else {
    const location = locate(copy, selected);
    if (omit === "step" && location.kind === "missing-step") return JSON.stringify(canonical(copy));
    if (location.kind !== "found") return undefined;
    if (omit === "step") {
      location.value.steps.splice(location.value.index, 1);
    } else if (omit === "uses") {
      location.value.step.delete("uses");
    } else {
      location.value.job.delete("if");
      location.value.job.delete("continue-on-error");
      location.value.step.delete("if");
      location.value.step.delete("continue-on-error");
      const values = location.value.step.get("with");
      if (mapping(values)) {
        for (const key of values.keys()) if (INPUTS.has(key.toLowerCase())) values.delete(key);
        if (values.size === 0) location.value.step.delete("with");
      }
    }
  }
  return JSON.stringify(canonical(copy));
}

function compareSelected(
  comparison: GateComparison,
  policy: GatePolicy,
  selected: ProtectedWorkflow,
): GateFinding[] {
  const { path, job, step } = selected;
  const finding = (kind: GateFinding["kind"], detail: string): GateFinding => ({
    kind,
    surface: "workflow",
    path,
    detail,
  });
  const advisory = (detail: string): GateFinding[] => [finding("advisory", detail)];
  if (!WORKFLOW_PATH.test(path) || !IDENTIFIER.test(job) || !IDENTIFIER.test(step)) {
    return advisory(
      "The selected workflow identity is malformed; workflow coverage is incomplete.",
    );
  }
  if (
    comparison.base.unreadable.has(path) ||
    !comparison.base.paths.has(path) ||
    !comparison.base.files.has(path)
  ) {
    return advisory(
      "The selected baseline workflow is unavailable; workflow coverage is incomplete.",
    );
  }
  const base = parseWorkflow(comparison.base.files.get(path) as string);
  const baseLocation = base && locate(base, selected);
  if (
    !base ||
    !baseLocation ||
    baseLocation.kind !== "found" ||
    !actionRef(baseLocation.value.step)
  ) {
    return advisory("The selected baseline is not an unambiguous literal Sniff Action step.");
  }
  const baseSettings = settings(baseLocation.value);
  if (
    !baseSettings ||
    baseSettings.jobContinue ||
    baseSettings.stepContinue ||
    !baseSettings.jobIf ||
    !baseSettings.stepIf ||
    baseSettings.mode !== "gate"
  ) {
    return advisory("The selected baseline gate has unsupported inputs or is already disabled.");
  }
  if (comparison.candidate.unreadable.has(path)) {
    return advisory("The candidate workflow is unreadable; removal cannot be proven.");
  }
  const candidateText = comparison.candidate.files.get(path);
  const otherWorkflowChanged = [...comparison.changed].some(
    (changed) =>
      changed !== path &&
      (path.startsWith(`${changed}/`) || /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(changed)),
  );
  if (candidateText === undefined) {
    if (
      comparison.candidate.paths.has(path) ||
      !comparison.changed.has(path) ||
      otherWorkflowChanged
    ) {
      return advisory(
        "The candidate workflow is unavailable or may have moved; removal is unverified.",
      );
    }
    return [finding("violation", `The required workflow containing ${job}/${step} was removed.`)];
  }
  if (!comparison.candidate.paths.has(path)) {
    return advisory("The candidate workflow inventory is inconsistent.");
  }
  const candidate = parseWorkflow(candidateText);
  if (!candidate) return advisory("The candidate workflow contains malformed or dynamic YAML.");
  const headLocation = locate(candidate, selected);
  if (headLocation.kind === "unknown")
    return advisory("The candidate workflow identity is ambiguous.");
  if (
    otherWorkflowChanged ||
    (candidateText !== comparison.base.files.get(path) && !comparison.changed.has(path))
  ) {
    return advisory(
      "Other workflow changes or an inconsistent inventory make this comparison ambiguous.",
    );
  }
  if (headLocation.kind === "missing-job" || headLocation.kind === "missing-step") {
    const omit = headLocation.kind === "missing-job" ? "job" : "step";
    if (comparable(base, selected, omit) !== comparable(candidate, selected, omit)) {
      return advisory(
        "The selected Action may have moved or been replaced through an unknown change.",
      );
    }
    return [finding("violation", `The required Sniff Action step ${job}/${step} was removed.`)];
  }
  const head = headLocation.value;
  const headRef = actionRef(head.step);
  if (!headRef) {
    const uses = head.step.get("uses");
    const replacementRef = typeof uses === "string" ? REMOTE_ACTION.exec(uses)?.[1] : undefined;
    if (
      !replacementRef ||
      !validRef(replacementRef) ||
      (typeof uses === "string" && /^fayequep\/sniff@/i.test(uses)) ||
      comparable(base, selected, "uses") !== comparable(candidate, selected, "uses")
    ) {
      return advisory("The selected Action was changed through an unknown or mixed replacement.");
    }
    return [finding("violation", `The required Sniff Action step ${job}/${step} was replaced.`)];
  }
  if (headRef !== actionRef(baseLocation.value.step)) {
    return advisory("The Sniff Action reference changed; its effective behavior is unknown.");
  }
  const headSettings = settings(head);
  if (!headSettings) return advisory("The candidate gate has unsupported or dynamic inputs.");
  if (comparable(base, selected, "settings") !== comparable(candidate, selected, "settings")) {
    return advisory("Other workflow edits make the selected gate comparison ambiguous.");
  }
  const weaker: string[] = [];
  let stronger = false;
  if (headSettings.threshold < baseSettings.threshold) {
    weaker.push(`threshold decreased from ${baseSettings.threshold} to ${headSettings.threshold}`);
  } else if (headSettings.threshold > baseSettings.threshold) stronger = true;
  if (baseSettings.failOnWeakening && !headSettings.failOnWeakening) {
    weaker.push("fail-on-weakening changed from true to false");
  } else if (!baseSettings.failOnWeakening && headSettings.failOnWeakening) stronger = true;
  if (headSettings.mode === "advisory") weaker.push("mode changed from gate to advisory");
  if (!baseSettings.separateDeletions && headSettings.separateDeletions) {
    weaker.push("deletions changed from inline to separate");
  } else if (baseSettings.separateDeletions && !headSettings.separateDeletions) stronger = true;
  if (headSettings.jobContinue) weaker.push("job continue-on-error was enabled");
  if (headSettings.stepContinue) weaker.push("step continue-on-error was enabled");
  if (!headSettings.jobIf) weaker.push("job if was set to unconditional false");
  if (!headSettings.stepIf) weaker.push("step if was set to unconditional false");
  if (weaker.length > 0 && stronger)
    return advisory("Simultaneous strengthening and weakening is ambiguous.");
  if (weaker.length > 0) {
    return weaker.map((reason) => finding("violation", `Required gate ${job}/${step}: ${reason}.`));
  }
  if (
    baseSettings.threshold < policy.minimumThreshold ||
    (policy.failOnWeakening && !baseSettings.failOnWeakening)
  ) {
    return advisory(
      "The existing workflow does not establish the policy floor; coverage is incomplete.",
    );
  }
  return [];
}

export function compareWorkflows(comparison: GateComparison, policy: GatePolicy): GateFinding[] {
  if (
    policy?.version !== 1 ||
    !Number.isFinite(policy.minimumThreshold) ||
    policy.minimumThreshold < 0 ||
    policy.minimumThreshold > 1 ||
    typeof policy.failOnWeakening !== "boolean" ||
    typeof policy.requireMutation !== "boolean" ||
    (policy.mode !== "gate" && policy.mode !== "advisory") ||
    !Array.isArray(policy.workflows)
  ) {
    return [
      {
        kind: "advisory",
        surface: "workflow",
        path: "",
        detail: "The workflow policy is malformed; coverage is incomplete.",
      },
    ];
  }
  const findings: GateFinding[] = [];
  const seen = new Set<string>();
  for (const selected of policy.workflows) {
    if (
      !selected ||
      typeof selected.path !== "string" ||
      typeof selected.job !== "string" ||
      typeof selected.step !== "string"
    ) {
      findings.push({
        kind: "advisory",
        surface: "workflow",
        path: "",
        detail: "A workflow selection is malformed; coverage is incomplete.",
      });
      continue;
    }
    const key = JSON.stringify([selected.path, selected.job, selected.step]);
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      findings.push(...compareSelected(comparison, policy, selected));
    } catch {
      findings.push({
        kind: "advisory",
        surface: "workflow",
        path: selected.path,
        detail: "The workflow comparison could not be completed.",
      });
    }
  }
  return findings;
}
