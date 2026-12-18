import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cargo = vi.hoisted(() => ({
  list: {} as Record<string, unknown>,
  junit: "",
  status: 0,
  sequence: [] as { list: Record<string, unknown>; junit: string }[],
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
            workspace_root: String(options.cwd),
            packages: [
              {
                name: "demo",
                manifest_path: at("Cargo.toml"),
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
      if (args[1] === "list") {
        const next = cargo.sequence.shift();
        if (next) Object.assign(cargo, next);
        return reply(JSON.stringify({ "rust-suites": cargo.list }));
      }
      const config = String(args[args.indexOf("--tool-config-file") + 1]).slice("sniff:".length);
      const store = /dir = "(.*)"/.exec(readFileSync(config, "utf8"))?.[1] ?? "";
      mkdirSync(join(store, "sniff"), { recursive: true });
      writeFileSync(join(store, "sniff", "junit.xml"), cargo.junit);
      return reply("", cargo.status);
    },
  };
});

const { runRustCensus } = await import("../src/languages/rust/census.js");
const { runCheck } = await import("../src/check.js");
const { createRepo } = await import("./helpers/repo.js");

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

describe("Rust census of rows with several candidate generators", () => {
  const DISABLED = "#[cfg(windows)]\n#[test]\nfn group() {\n    assert!(true);\n}\n";
  const NESTED = (check: string) =>
    `mod group {\n    #[rstest::rstest]\n    #[case(1)]\n    fn rows(#[case] n: i32) {\n        assert!(${check});\n    }\n}\n`;
  const source = (comment: string, nested: string, disabledFirst: boolean) =>
    `// ${comment}\n#[test]\nfn kept() {\n    assert!(true);\n}\n\n${
      disabledFirst ? DISABLED + nested : nested + DISABLED
    }`;

  for (const disabledFirst of [true, false]) {
    const order = disabledFirst ? "disabled function first" : "nested generator first";
    const verdict = (head: string) => {
      const repo = createRepo();
      try {
        repo.write("Cargo.toml", '[package]\nname = "demo"\nversion = "0.1.0"\n');
        repo.write("Cargo.lock", "version = 4\n");
        repo.write("src/lib.rs", "pub fn add() {}\n");
        repo.write("tests/api.rs", source("base", NESTED("n > 0"), disabledFirst));
        const base = repo.commit("base");
        repo.write("tests/api.rs", head);
        cargo.list = {
          demo: suite("demo", "lib", {}),
          "demo::api": suite("demo::api", "test", { kept: false, "group::rows::case_1": false }),
        };
        cargo.junit = junit([
          ["demo::api", "kept", "passed"],
          ["demo::api", "group::rows::case_1", "passed"],
        ]);
        return runCheck({
          cwd: repo.dir,
          base,
          head: repo.commit("head"),
          mutation: false,
          calibrate: false,
        });
      } finally {
        repo.cleanup();
      }
    };

    it(`keeps a comment-only change verified (${order})`, () => {
      const result = verdict(source("head", NESTED("n > 0"), disabledFirst));
      expect(result.error, JSON.stringify(result.census?.head.reason)).toBeNull();
      expect(result.status).not.toBe("fail");
      expect(result.census?.head.tests.map(({ name }) => name)).toEqual([
        "kept",
        "group::rows::case_1",
      ]);
    });

    it(`refuses a row whose candidate generator changed (${order})`, () => {
      const result = verdict(source("base", NESTED("n >= 0"), disabledFirst));
      expect(result.error?.code).toBe("census_unverified");
      expect(result.weakening).toContainEqual(
        expect.objectContaining({ rule: "census_unverified", test: "group::rows::case_1" }),
      );
    });
  }
});

describe("Rust census of rows beside disabled or commented gates", () => {
  const side = (rows: string[]) => ({
    list: {
      demo: suite("demo", "lib", {}),
      "demo::api": suite("demo::api", "test", Object.fromEntries(rows.map((row) => [row, false]))),
    },
    junit: junit(rows.map((row): [string, string, "passed"] => ["demo::api", row, "passed"])),
  });
  const check = (base: string, head: string, before: string[], after: string[]) => {
    const repo = createRepo();
    try {
      repo.write("Cargo.toml", '[package]\nname = "demo"\nversion = "0.1.0"\n');
      repo.write("Cargo.lock", "version = 4\n");
      repo.write("src/lib.rs", "pub fn add() {}\n");
      repo.write("tests/api.rs", base);
      const baseSha = repo.commit("base");
      repo.write("tests/api.rs", head);
      cargo.sequence = [side(before), side(after)];
      return runCheck({
        cwd: repo.dir,
        base: baseSha,
        head: repo.commit("head"),
        mutation: false,
        calibrate: false,
      });
    } finally {
      cargo.sequence = [];
      repo.cleanup();
    }
  };
  const errors = (verdict: ReturnType<typeof check>) =>
    verdict.weakening
      .filter(({ severity }) => severity === "error")
      .map(({ rule, test }) => `${rule}:${test}`);

  it("blocks a removed rstest case beside a disabled module of the same name", () => {
    const source = (cases: string) =>
      `#[rstest::rstest]\n${cases}fn check(#[case] n: i32) {\n    assert!(n > 0);\n}\n\n#[cfg(not(test))]\nmod check {\n    #[test]\n    fn case_2() {\n        assert!(true);\n    }\n}\n`;
    const verdict = check(
      source("#[case(1)]\n#[case(2)]\n"),
      source("#[case(1)]\n"),
      ["check::case_1", "check::case_2"],
      ["check::case_1"],
    );
    expect(verdict.census?.base.tests.map(({ name }) => name)).toEqual([
      "check::case_1",
      "check::case_2",
    ]);
    expect(errors(verdict)).toContain("test_deleted:check::case_2");
    expect(verdict.status).toBe("fail");
  });

  for (const gate of ["all(not(test), true)", "not(any(test, false))"]) {
    it(`keeps a generator change verified beside a function disabled by ${gate}`, () => {
      const source = (check: string) =>
        `#[test]\nfn kept() {\n    assert!(true);\n}\n\n#[cfg(${gate})]\n#[test]\nfn group() {\n    assert!(true);\n}\n\nmod group {\n    #[rstest::rstest]\n    #[case(1)]\n    fn rows(#[case] n: i32) {\n        assert!(${check});\n    }\n}\n`;
      const rows = ["kept", "group::rows::case_1"];
      const verdict = check(source("n > 0"), source("n >= 0"), rows, rows);
      expect(verdict.error, JSON.stringify(verdict.weakening)).toBeNull();
      expect(verdict.census?.head.tests.map(({ name }) => name)).toEqual(rows);
    });
  }

  for (const placement of ["function", "module"]) {
    it(`evaluates a cfg gate containing a comment on a ${placement}`, { timeout: 60_000 }, () => {
      const gate = "#[cfg(all(test, /* native */ unix))]";
      const source = (comment: string) =>
        placement === "function"
          ? `// ${comment}\n${gate}\n#[test]\nfn works() {\n    assert!(true);\n}\n`
          : `// ${comment}\n${gate}\nmod native {\n    #[test]\n    fn works() {\n        assert!(true);\n    }\n}\n`;
      const row = placement === "function" ? "works" : "native::works";
      const verdict = check(source("base"), source("head"), [row], [row]);
      expect(verdict.error, JSON.stringify(verdict.census?.head.reason)).toBeNull();
      expect(verdict.census?.head.tests.map(({ name }) => name)).toEqual([row]);
    });
  }
});
