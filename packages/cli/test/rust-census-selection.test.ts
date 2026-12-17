import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CensusRequest } from "../src/census/types.js";
import { runCheck } from "../src/check.js";
import { scanWithGrammar } from "../src/languages/tree-sitter.js";
import type { Verdict } from "../src/verdict.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const census = vi.hoisted(() => vi.fn());
vi.mock("../src/languages/rust/census.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/languages/rust/census.js")>()),
  runRustCensus: census,
}));

const binary = (file: string) =>
  file.startsWith("tests/") ? `demo::${file.slice(6, -3)}` : "demo";

function stubCensus(request: CensusRequest) {
  const facts = scanWithGrammar(
    "rust",
    request.files.map((path) => ({
      path,
      source: readFileSync(join(request.root, path), "utf8"),
    })),
  );
  return {
    tests: request.files.flatMap((file, index) => {
      const scanned = facts[index];
      return typeof scanned === "string" || scanned === undefined
        ? []
        : scanned.map((test) => ({
            file,
            name: test.name,
            identity: JSON.stringify([binary(file), test.name]),
            status: "passed" as const,
            assertions: null,
            line: test.line,
          }));
    }),
    focused: [],
    state: "ok" as const,
    reason: null,
  };
}

let repo: Repo;
let base: string;

const check = (): Verdict =>
  runCheck({ cwd: repo.dir, base, head: repo.commit("head"), mutation: false, calibrate: false });
const errors = (verdict: Verdict) =>
  verdict.weakening
    .filter(({ severity }) => severity === "error")
    .map(({ rule, file, test }) => `${rule}:${file}:${test ?? ""}`);
const requested = () => census.mock.calls.flatMap(([request]) => (request as CensusRequest).files);

const LIB = (extra: string, body = "a + b") =>
  `pub fn add(a: i32, b: i32) -> i32 {\n    ${body}\n}\n${extra}`;

beforeEach(() => {
  repo = createRepo();
  repo.write("Cargo.toml", '[package]\nname = "demo"\nversion = "0.1.0"\n');
  repo.write("Cargo.lock", "version = 4\n");
  census.mockReset();
  census.mockImplementation(stubCensus);
});
afterEach(() => repo.cleanup());

describe("Rust census source selection", () => {
  it("leaves out sources whose scan finds no tests", () => {
    repo.write(
      "src/lib.rs",
      LIB(
        "// Unit tests use #[test] in src/tests.rs.\n#[cfg(test)]\nmod tests;\n\n#[cfg(test)]\nfn helper() -> i32 {\n    1\n}\n",
      ),
    );
    repo.write(
      "src/tests.rs",
      "use super::*;\n\n#[test]\nfn adds() {\n    assert_eq!(add(1, 2), 3);\n}\n",
    );
    base = repo.commit("base");
    repo.write(
      "src/lib.rs",
      LIB(
        "// Unit tests use #[test] in src/tests.rs.\n#[cfg(test)]\nmod tests;\n\n#[cfg(test)]\nfn helper() -> i32 {\n    1\n}\n",
        "b + a",
      ),
    );
    const verdict = check();
    expect(requested()).not.toContain("src/lib.rs");
    expect(verdict.error).toBeNull();
    expect(verdict.status).toBe("skipped");
  });

  it("blocks a deleted QuickCheck property in a source file", () => {
    const property =
      "\n#[quickcheck_macros::quickcheck]\nfn property(n: u8) -> bool {\n    n == n\n}\n";
    repo.write("src/lib.rs", LIB(property));
    base = repo.commit("base");
    repo.write("src/lib.rs", LIB(""));
    const verdict = check();
    expect(errors(verdict)).toContain("test_deleted:src/lib.rs:property");
    expect(verdict.status).toBe("fail");
  });

  it("blocks a deleted inline unit test", () => {
    const tests = (body: string) => `\n#[cfg(test)]\nmod tests {\n    use super::*;\n${body}}\n`;
    const a = "    #[test]\n    fn a() {\n        assert_eq!(add(1, 1), 2);\n    }\n";
    const b = "    #[test]\n    fn b() {\n        assert_eq!(add(2, 2), 4);\n    }\n";
    repo.write("src/lib.rs", LIB(tests(a + b)));
    base = repo.commit("base");
    repo.write("src/lib.rs", LIB(tests(a)));
    const verdict = check();
    expect(errors(verdict)).toContain("test_deleted:src/lib.rs:tests::b");
    expect(verdict.status).toBe("fail");
  });

  it("does not pair a deleted test with a same-named test in another binary", () => {
    const test = (name: string, body: string) => `#[test]\nfn ${name}() {\n    ${body}\n}\n`;
    repo.write("tests/api.rs", test("kept", "assert!(true);") + test("old", "assert_eq!(1, 1);"));
    repo.write("tests/peer.rs", test("other", "assert!(true);"));
    base = repo.commit("base");
    repo.write("tests/api.rs", test("kept", "assert!(true);"));
    repo.write("tests/peer.rs", test("other", "assert!(true);") + test("old", "assert!(true);"));
    const verdict = check();
    expect(errors(verdict)).toContain("test_deleted:tests/api.rs:old");
    expect(verdict.status).toBe("fail");
  });

  it("pairs tests across a Git rename of an integration test", () => {
    const tests =
      "#[test]\nfn creates() {\n    assert_eq!(1 + 1, 2);\n}\n\n#[test]\nfn zeros() {\n    assert_eq!(0 + 0, 0);\n}\n";
    repo.write("tests/api.rs", tests);
    base = repo.commit("base");
    repo.remove("tests/api.rs");
    repo.write("tests/api_v2.rs", tests);
    const verdict = check();
    expect(errors(verdict)).toEqual([]);
    expect(verdict.status).toBe("pass");
  });
});
