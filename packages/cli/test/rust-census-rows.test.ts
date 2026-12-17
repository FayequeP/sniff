import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cargo = vi.hoisted(() => ({
  list: {} as Record<string, unknown>,
  junit: "",
  status: 0,
}));

vi.mock("../src/budget.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/budget.js")>();
  return {
    ...actual,
    spawnWithBudget: (...call: Parameters<typeof actual.spawnWithBudget>) => {
      const [command, args, options] = call;
      if (command !== "cargo") return actual.spawnWithBudget(...call);
      const reply = (stdout: string, status = 0) =>
        ({ stdout, stderr: "", status, signal: null, pid: 0, output: [] }) as ReturnType<
          typeof actual.spawnWithBudget
        >;
      if (args[0] === "metadata") {
        const at = (path: string) => join(String(options.cwd), path);
        return reply(
          JSON.stringify({
            packages: [
              {
                name: "demo",
                targets: [
                  { name: "demo", kind: ["lib"], src_path: at("src/lib.rs") },
                  { name: "api", kind: ["test"], src_path: at("tests/api.rs") },
                ],
              },
            ],
          }),
        );
      }
      if (args[1] === "--version") return reply("cargo-nextest 0.9.152\n");
      if (args[1] === "list") return reply(JSON.stringify({ "rust-suites": cargo.list }));
      const config = String(args[args.indexOf("--tool-config-file") + 1]).slice("sniff:".length);
      const store = /dir = "(.*)"/.exec(readFileSync(config, "utf8"))?.[1] ?? "";
      mkdirSync(join(store, "sniff"), { recursive: true });
      writeFileSync(join(store, "sniff", "junit.xml"), cargo.junit);
      return reply("", cargo.status);
    },
  };
});

const { runRustCensus } = await import("../src/languages/rust/census.js");

const suite = (binary: string, kind: string, tests: Record<string, boolean>) => ({
  "package-name": "demo",
  "binary-id": binary,
  "binary-name": binary === "demo" ? "demo" : binary.slice("demo::".length),
  kind,
  testcases: Object.fromEntries(
    Object.entries(tests).map(([name, ignored]) => [
      name,
      { ignored, "filter-match": { status: "matches" } },
    ]),
  ),
});
const junit = (cases: [string, string, "passed" | "failed" | "skipped"][]) =>
  `<testsuites>${cases
    .map(
      ([suite, name, outcome]) =>
        `<testcase name="${name}" classname="${suite}">${
          outcome === "failed" ? "<failure/>" : outcome === "skipped" ? "<skipped/>" : ""
        }</testcase>`,
    )
    .join("")}</testsuites>`;

const RSTEST = `#[test]
fn kept() {
    assert!(true);
}

#[rstest::rstest]
#[case(1)]
#[case(2)]
fn check(#[case] n: i32) {
    assert!(n == 1);
}
`;

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sniff-rust-rows-"));
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "tests"));
  writeFileSync(join(root, "src", "lib.rs"), "pub fn add() {}\n");
  writeFileSync(join(root, "tests", "api.rs"), RSTEST);
  cargo.list = {
    demo: suite("demo", "lib", {}),
    "demo::api": suite("demo::api", "test", {
      kept: false,
      "check::case_1": false,
      "check::case_2": false,
    }),
  };
  cargo.status = 0;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const census = () => runRustCensus({ root, cwd: root, files: ["tests/api.rs"] });

describe("Rust census of generated rows", () => {
  it("reports each rstest row with a binary-qualified identity", () => {
    cargo.junit = junit([
      ["demo::api", "kept", "passed"],
      ["demo::api", "check::case_1", "passed"],
      ["demo::api", "check::case_2", "passed"],
    ]);
    const run = census();
    expect(run.state, run.reason ?? "").toBe("ok");
    expect(run.tests.map(({ name, identity, status }) => `${name} ${identity} ${status}`)).toEqual([
      'kept ["demo::api","kept"] passed',
      'check::case_1 ["demo::api","check::case_1"] passed',
      'check::case_2 ["demo::api","check::case_2"] passed',
    ]);
  });

  it("fails when a generated row fails beside a passing sibling", () => {
    cargo.junit = junit([
      ["demo::api", "kept", "passed"],
      ["demo::api", "check::case_1", "passed"],
      ["demo::api", "check::case_2", "failed"],
    ]);
    cargo.status = 100;
    const run = census();
    expect(run.state).toBe("failed");
    expect(run.tests).toContainEqual(
      expect.objectContaining({ name: "check::case_2", status: "failed" }),
    );
  });

  it("reports an ignored generated row as skipped", () => {
    (cargo.list["demo::api"] as ReturnType<typeof suite>).testcases["check::case_2"] = {
      ignored: true,
      "filter-match": { status: "mismatch", reason: "ignored" },
    } as never;
    cargo.junit = junit([
      ["demo::api", "kept", "passed"],
      ["demo::api", "check::case_1", "passed"],
      ["demo::api", "check::case_2", "skipped"],
    ]);
    expect(census().tests).toContainEqual(
      expect.objectContaining({ name: "check::case_2", status: "skipped" }),
    );
  });

  it("fails on a failing test outside the attributed files", () => {
    cargo.list["demo"] = suite("demo", "lib", { "tests::other": false });
    cargo.junit = junit([
      ["demo", "tests::other", "failed"],
      ["demo::api", "kept", "passed"],
      ["demo::api", "check::case_1", "passed"],
      ["demo::api", "check::case_2", "passed"],
    ]);
    cargo.status = 100;
    const run = census();
    expect(run.state).toBe("failed");
    expect(run.reason).toBe("1 Rust test failed");
  });
});
