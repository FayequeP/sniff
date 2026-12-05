import { describe, expect, it } from "vitest";
import type { GateComparison, GatePolicy, GateSnapshot } from "../src/gate-types.js";
import { compareWorkflows } from "../src/gate-workflow.js";

const path = ".github/workflows/sniff.yml";
const policy: GatePolicy = {
  version: 1,
  minimumThreshold: 0.8,
  failOnWeakening: true,
  requireMutation: true,
  mode: "gate",
  workflows: [{ path, job: "verify", step: "gate" }],
};

function workflow(
  options: { inputs?: string[]; job?: string[]; step?: string[]; uses?: string } = {},
): string {
  return [
    "name: CI",
    "on: push",
    "jobs:",
    "  verify:",
    "    runs-on: ubuntu-latest",
    ...(options.job ?? []).map((line) => `    ${line}`),
    "    steps:",
    "      - uses: actions/checkout@v4",
    "      - id: gate",
    `        uses: ${options.uses ?? "FayequeP/sniff@v1"}`,
    ...(options.step ?? []).map((line) => `        ${line}`),
    ...(options.inputs
      ? ["        with:", ...options.inputs.map((line) => `          ${line}`)]
      : []),
    "",
  ].join("\n");
}

function snapshot(text: string | null): GateSnapshot {
  return {
    files: new Map(text === null ? [] : [[path, text]]),
    paths: new Set(text === null ? [] : [path]),
    unreadable: new Set(),
  };
}

function comparison(base: string | null, candidate: string | null): GateComparison {
  return {
    base: snapshot(base),
    candidate: snapshot(candidate),
    changed: new Set(base === candidate ? [] : [path]),
  };
}

function compare(base: string | null, candidate: string | null, currentPolicy = policy) {
  return compareWorkflows(comparison(base, candidate), currentPolicy);
}

function expectViolation(base: string, candidate: string | null, proof: string): void {
  expect(compare(base, candidate)).toContainEqual({
    kind: "violation",
    surface: "workflow",
    path,
    detail: expect.stringContaining(proof),
  });
}

function expectAdvisory(base: string | null, candidate: string | null): void {
  const result = compare(base, candidate);
  expect(result.some((finding) => finding.kind === "advisory")).toBe(true);
  expect(result.some((finding) => finding.kind === "violation")).toBe(false);
}

describe("static workflow gate comparison", () => {
  it("does not infer protected workflows when policy selects none", () => {
    expect(compare(workflow(), null, { ...policy, workflows: [] })).toEqual([]);
  });

  it("ignores comments, key reordering, equivalent defaults, and strengthening", () => {
    const base = workflow();
    const formatted = `# comment\njobs:\n  verify:\n    steps:\n      - uses: actions/checkout@v4\n      - uses: FayequeP/sniff@v1\n        id: gate\n        with:\n          mode: gate\n          threshold: 0.8\n          fail-on-weakening: true\n    runs-on: ubuntu-latest\non: push\nname: CI\n`;
    expect(compare(base, formatted)).toEqual([]);
    expect(compare(base, workflow({ inputs: ["threshold: 0.9"] }))).toEqual([]);
    expect(
      compare(base, workflow({ inputs: ["threshold: ''", "mode: ''", "fail-on-weakening: ''"] })),
    ).toEqual([]);
    const permittedBase = base.replace("jobs:\n", "permissions:\n  contents: read\njobs:\n");
    const permittedCandidate = workflow({ inputs: ["threshold: 0.7"] }).replace(
      "jobs:\n",
      "permissions:\n  contents: read\njobs:\n",
    );
    expectViolation(permittedBase, permittedCandidate, "threshold decreased");
  });

  it("does not call a policy mismatch an introduced violation or strengthening a weakening", () => {
    const higherFloor = { ...policy, minimumThreshold: 0.95 };
    const unchanged = compare(workflow(), workflow(), higherFloor);
    const stronger = compare(workflow(), workflow({ inputs: ["threshold: 0.9"] }), higherFloor);
    expect(unchanged).toEqual([expect.objectContaining({ kind: "advisory" })]);
    expect(stronger).toEqual([expect.objectContaining({ kind: "advisory" })]);
  });

  it("proves removal of the selected workflow, job, and literal Action step", () => {
    const base = workflow();
    expectViolation(base, null, "workflow containing verify/gate was removed");
    const withoutStep = base.replace("      - id: gate\n        uses: FayequeP/sniff@v1\n", "");
    expectViolation(base, withoutStep, "step verify/gate was removed");
    const otherJob = "  other:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n";
    expectViolation(
      base + otherJob,
      `name: CI\non: push\njobs:\n${otherJob}`,
      "step verify/gate was removed",
    );
  });

  it("proves an isolated literal replacement but not an opaque replacement or reference change", () => {
    const base = workflow();
    expectViolation(base, workflow({ uses: "actions/checkout@v4" }), "was replaced");
    expectAdvisory(base, workflow({ uses: "./.github/actions/check" }));
    expectAdvisory(base, base.replace("uses: FayequeP/sniff@v1", "run: sniff check"));
    expectAdvisory(base, workflow({ uses: "FayequeP/sniff@v2" }));
    expectAdvisory(base, workflow({ uses: "FayequeP/sniff@invalid?ref" }));
    expectAdvisory(base, workflow({ uses: "FayequeP/sniff/child@v1" }));
    expectAdvisory(base, workflow({ uses: "actions/checkout@v4", inputs: ["fetch-depth: 0"] }));
  });

  it("does not claim a deletion when the selected step or job may have moved or been renamed", () => {
    const base = workflow();
    expectAdvisory(base, base.replace("id: gate", "id: renamed"));
    expectAdvisory(base, base.replace("  verify:", "  renamed:"));
    expectAdvisory(base, base.replace("id: gate", "id: GATE"));
    const deleted = comparison(base, null);
    const moved = { ...deleted, changed: new Set([path, ".github/workflows/new.yaml"]) };
    expect(compareWorkflows(moved, policy)).toEqual([
      expect.objectContaining({ kind: "advisory" }),
    ]);
    const ancestorReplaced = {
      ...deleted,
      changed: new Set([path, ".github/workflows"]),
      candidate: {
        files: new Map(),
        paths: new Set([".github/workflows"]),
        unreadable: new Set([".github/workflows"]),
      },
    };
    expect(compareWorkflows(ancestorReplaced, policy)).toEqual([
      expect.objectContaining({ kind: "advisory" }),
    ]);
    const localAction = base.replace(
      "    steps:\n",
      "    steps:\n      - uses: ./.github/actions/wrapper\n",
    );
    expectAdvisory(
      localAction,
      localAction.replace("      - id: gate\n        uses: FayequeP/sniff@v1\n", ""),
    );
  });

  it("compares thresholds against the effective base, including Action defaults", () => {
    const defaulted = workflow();
    expectViolation(defaulted, workflow({ inputs: ["threshold: 0.7"] }), "0.8 to 0.7");
    expectViolation(workflow({ inputs: ["threshold: '0.9'"] }), defaulted, "0.9 to 0.8");
    expectViolation(
      workflow({ inputs: ["threshold: 0.9"] }),
      workflow({ inputs: ["threshold: ' 0.85 '"] }),
      "0.9 to 0.85",
    );
    expect(compare(defaulted, workflow({ inputs: ["threshold: 0.8"] }))).toEqual([]);
    expect(compare(defaulted, workflow({ inputs: ["threshold: 1"] }))).toEqual([]);
    expectViolation(defaulted, workflow({ inputs: ["threshold: 0.7"] }), "threshold decreased");
    expect(
      compare(workflow({ inputs: ["threshold: 0.9"] }), workflow({ inputs: ["threshold: 0.85"] }), {
        ...policy,
        minimumThreshold: 0.95,
      }),
    ).toEqual([
      expect.objectContaining({
        kind: "violation",
        detail: expect.stringContaining("0.9 to 0.85"),
      }),
    ]);
  });

  it("does not compare mutation settings for other operations", () => {
    for (const operation of ["gate-guard", "comment-guard", "comment-publish", "unknown"]) {
      const base = workflow({ inputs: [`operation: ${operation}`, "threshold: 0.9"] });
      const candidate = workflow({ inputs: [`operation: ${operation}`] });
      expectAdvisory(base, candidate);
      expectAdvisory(base, workflow({ inputs: ["threshold: 0.8"] }));
      expectAdvisory(workflow({ inputs: ["threshold: 0.9"] }), candidate);
      expectAdvisory(base, base);
      expectAdvisory(base, null);
      expectAdvisory(base, workflow({ inputs: [`operation: ${operation}`, "mode: advisory"] }));
    }
    expectAdvisory(
      workflow({ inputs: ["threshold: 0.9"] }),
      workflow({ inputs: ["operation: null", "threshold: 0.8"] }),
    );
    expectAdvisory(
      workflow({ inputs: ["threshold: 0.9"] }),
      workflow({ inputs: [`operation: \${{ inputs.operation }}`, "threshold: 0.8"] }),
    );
  });

  it("compares mutation settings for default and explicit analysis operations", () => {
    const analysisInputs = [
      [],
      ["operation: analysis"],
      ["operation: ''"],
      ["OPERATION: ' analysis '"],
    ];
    for (const baseInputs of analysisInputs) {
      for (const headInputs of analysisInputs) {
        expectViolation(
          workflow({ inputs: [...baseInputs, "threshold: 0.9"] }),
          workflow({ inputs: [...headInputs, "threshold: 0.8"] }),
          "threshold decreased from 0.9 to 0.8",
        );
      }
    }
    expectViolation(
      workflow({ inputs: ["operation: analysis"] }),
      workflow({ inputs: ["operation: analysis", "fail-on-weakening: false"] }),
      "fail-on-weakening changed from true to false",
    );
    expectViolation(
      workflow({ inputs: ["operation: analysis"] }),
      workflow({ inputs: ["operation: analysis", "mode: advisory"] }),
      "mode changed from gate to advisory",
    );
  });

  it("treats moving deletions to the separate check as weakening and the reverse as strengthening", () => {
    expectViolation(
      workflow(),
      workflow({ inputs: ["deletions: separate"] }),
      "deletions changed from inline to separate",
    );
    expect(compare(workflow({ inputs: ["deletions: separate"] }), workflow())).toEqual([]);
    expect(compare(workflow({ inputs: ["deletions: inline"] }), workflow())).toEqual([]);
    expectAdvisory(workflow(), workflow({ inputs: ["deletions: sometimes"] }));
  });

  it("proves gate downgrade, fail-on-weakening disablement, and literal skip settings", () => {
    const base = workflow();
    expectViolation(
      base,
      workflow({ inputs: ["mode: advisory"] }),
      "mode changed from gate to advisory",
    );
    expectViolation(
      base,
      workflow({ inputs: ["fail-on-weakening: false"] }),
      "fail-on-weakening changed from true to false",
    );
    expectViolation(
      base,
      workflow({ job: ["continue-on-error: true"] }),
      "job continue-on-error was enabled",
    );
    expectViolation(
      base,
      workflow({ step: ["continue-on-error: true"] }),
      "step continue-on-error was enabled",
    );
    expectViolation(
      base,
      workflow({ job: ["if: false"] }),
      "job if was set to unconditional false",
    );
    expectViolation(
      base,
      workflow({ step: ["if: 'false'"] }),
      "step if was set to unconditional false",
    );
  });

  it("does not report unchanged disabled baselines or already-false weakening inputs as new violations", () => {
    for (const base of [
      workflow({ inputs: ["mode: advisory"] }),
      workflow({ job: ["continue-on-error: true"] }),
      workflow({ step: ["continue-on-error: true"] }),
      workflow({ job: ["if: false"] }),
      workflow({ step: ["if: false"] }),
    ])
      expectAdvisory(base, base);
    const alreadyFalse = workflow({ inputs: ["fail-on-weakening: false"] });
    expectAdvisory(alreadyFalse, alreadyFalse);
    expect(
      compare(alreadyFalse, workflow({ inputs: ["fail-on-weakening: true"] })).every(
        (f) => f.kind !== "violation",
      ),
    ).toBe(true);
  });

  it("makes contradictory simultaneous changes and other mixed workflow edits advisory", () => {
    const base = workflow({ inputs: ["threshold: 0.9", "fail-on-weakening: false"] });
    const candidate = workflow({ inputs: ["threshold: 0.8", "fail-on-weakening: true"] });
    expectAdvisory(base, candidate);
    const changedNameAndThreshold = workflow({ inputs: ["threshold: 0.7"] }).replace(
      "name: CI",
      "name: New CI",
    );
    expectAdvisory(workflow(), changedNameAndThreshold);
    const otherWorkflowChanged = comparison(workflow(), workflow({ inputs: ["threshold: 0.7"] }));
    const result = compareWorkflows(
      { ...otherWorkflowChanged, changed: new Set([path, ".github/workflows/other.yml"]) },
      policy,
    );
    expect(result).toEqual([expect.objectContaining({ kind: "advisory" })]);
  });

  it.each([
    ["dynamic threshold", workflow({ inputs: [`threshold: \${{ inputs.threshold }}`] })],
    ["dynamic condition", workflow({ step: [`if: \${{ false }}`] })],
    ["unwrapped conditional expression", workflow({ step: ["if: github.event_name == 'push'"] })],
    [
      "dynamic unrelated input",
      workflow({ inputs: [`token: \${{ secrets.TOKEN }}`, "threshold: 0.5"] }),
    ],
    ["aliases", `${workflow()}defaults: &shared { threshold: 0.5 }\nmore: *shared\n`],
    ["anchor without alias", `${workflow()}defaults: &shared yes\n`],
    ["merge key", `${workflow()}defaults: { '<<': value }\n`],
    ["explicit tags", `${workflow()}something: !!str foo\n`],
    ["duplicate YAML keys", workflow({ inputs: ["threshold: 0.8", "threshold: 0.4"] })],
    [
      "case-insensitive input collision",
      workflow({ inputs: ["threshold: 0.8", "THRESHOLD: 0.4"] }),
    ],
    ["multiple documents", `${workflow()}---\njobs: {}\n`],
    ["invalid YAML", "jobs: [unterminated"],
    ["non-string mapping key", `${workflow()}42: value\n`],
    ["old YAML directive", `%YAML 1.1\n---\n${workflow()}`],
  ])("treats %s as advisory", (_name, candidate) => {
    expectAdvisory(workflow(), candidate);
  });

  it.each([
    ["a mapping for threshold", "threshold: { value: 0.5 }"],
    ["a boolean threshold", "threshold: false"],
    ["a null threshold", "threshold: null"],
    ["an out-of-range threshold", "threshold: 2"],
    ["an invalid fail value", "fail-on-weakening: perhaps"],
    ["an invalid mode", "mode: false"],
  ])("treats %s as advisory", (_name, input) => {
    expectAdvisory(workflow(), workflow({ inputs: [input] }));
  });

  it("does not coerce malformed workflow types into a deletion or disablement", () => {
    const base = workflow();
    for (const candidate of [
      base.replace("  verify:\n", "  verify: []\n  unrelated:\n"),
      base.replace("    steps:\n", "    steps: wrong\n    ignored:\n"),
      base.replace("id: gate", "id: 123"),
      workflow({ step: ["continue-on-error: 'true'"] }),
      workflow({ step: ["if: null"] }),
      base.replace("        uses: FayequeP/sniff@v1", "        uses: [bad]"),
      base.replace("actions/checkout@v4", "invalid-action"),
      base.replace("actions/checkout@v4", "actions/checkout/../other@v4"),
      base.replace("    runs-on: ubuntu-latest", "    runs-on: { labels: [42] }"),
      base.replace("on: push", "on: false"),
      base.replace("jobs:\n", "permissions: { typo: read }\njobs:\n"),
      base.replace(
        "    runs-on: ubuntu-latest",
        "    runs-on: ubuntu-latest\n    timeout-minutes: [2]",
      ),
    ])
      expectAdvisory(base, candidate);
    const otherInvalidJob = "  other:\n    runs-on: ubuntu-latest\n    steps: wrong\n";
    expectAdvisory(
      base + otherInvalidJob,
      workflow({ inputs: ["threshold: 0.5"] }) + otherInvalidJob,
    );
    const reusableJob = "  other:\n    uses: owner/repo/.github/workflows/reuse.yml@v1\n";
    expectAdvisory(base + reusableJob, workflow({ inputs: ["threshold: 0.5"] }) + reusableJob);
    const unsupportedTrigger = base.replace("on: push", "on:\n  push:\n    branches: [main]");
    expectAdvisory(
      unsupportedTrigger,
      unsupportedTrigger.replace(
        "uses: FayequeP/sniff@v1",
        "uses: FayequeP/sniff@v1\n        with:\n          threshold: 0.5",
      ),
    );
  });

  it("requires an unambiguous and available baseline before finding a violation", () => {
    const base = workflow();
    const candidate = workflow({ inputs: ["threshold: 0.5"] });
    expectAdvisory(null, candidate);
    expectAdvisory(base.replace("id: gate", "id: other"), candidate);
    expectAdvisory(base.replace("FayequeP/sniff@v1", "actions/checkout@v4"), candidate);
    expectAdvisory(`${base}      - id: GATE\n        uses: actions/checkout@v4\n`, candidate);
    expectAdvisory(base.replace("  verify:", "  VERIFY:"), candidate);
    expectAdvisory(workflow({ inputs: [`threshold: \${{ inputs.base }}`] }), candidate);
    expectAdvisory(workflow({ inputs: ["threshold: invalid"] }), candidate);
    const state = comparison(base, null);
    const unreadable = { ...state, candidate: { ...state.candidate, unreadable: new Set([path]) } };
    expect(compareWorkflows(unreadable, policy)).toEqual([
      expect.objectContaining({ kind: "advisory" }),
    ]);
  });

  it("handles an inconsistent or incomplete file inventory as advisory", () => {
    const state = comparison(workflow(), null);
    const presentButUnread = {
      ...state,
      candidate: { ...state.candidate, paths: new Set([path]) },
    };
    expect(compareWorkflows(presentButUnread, policy)).toEqual([
      expect.objectContaining({ kind: "advisory" }),
    ]);
    expect(compareWorkflows({ ...state, changed: new Set() }, policy)).toEqual([
      expect.objectContaining({ kind: "advisory" }),
    ]);
    const invalidPolicy = { ...policy, version: 2 } as unknown as GatePolicy;
    expect(compareWorkflows(state, invalidPolicy)).toEqual([
      expect.objectContaining({ kind: "advisory" }),
    ]);
    expect(compareWorkflows(state, null as unknown as GatePolicy)).toEqual([
      expect.objectContaining({ kind: "advisory" }),
    ]);
    const invalidPath = {
      ...policy,
      workflows: [{ path: "other.yml", job: "verify", step: "gate" }],
    };
    expect(compareWorkflows(state, invalidPath)).toEqual([
      expect.objectContaining({ kind: "advisory" }),
    ]);
  });
});
