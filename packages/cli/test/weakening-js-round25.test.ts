import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const test = (matcher: string, prefix = "") =>
  `${prefix}test('invoice',()=>expect(globalThis.reading).${matcher});`;

function checkBoth(repo: Repo, base: string, severity: "warning" | "error") {
  for (const fixed of [false, true]) {
    if (fixed) repo.commit("head");
    const verdict = runCheck({
      cwd: repo.dir,
      base,
      head: fixed ? "HEAD" : undefined,
      mutation: false,
    });
    expect(verdict.error).toBeNull();
    expect(verdict.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity }),
    );
    if (severity === "warning") {
      expect(verdict.weakening.some((finding) => finding.severity === "error")).toBe(false);
    }
  }
}

describe("round-twenty-five change-set proof boundary", () => {
  it.each([
    ["__mocks__/ext.js", "exports.reading=2;", "exports.reading=true;"],
    ["fixtures/reading.json", "2", "true"],
    [".env", "PRICE=2", "PRICE=9"],
    ["README.md", "a", "b"],
  ])("warns when a non-module file changes beside the loosening: %s", (path, before, after) => {
    const repo = createRepo();
    try {
      repo.write(path, before);
      repo.write("invoice.test.mjs", test("toEqual(2)"));
      const base = repo.commit("base");
      repo.write(path, after);
      repo.write("invoice.test.mjs", test("toBeTruthy()"));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it.each([
    ["binary change", (repo: Repo) => repo.write("data.bin", Buffer.from([0, 1, 2]))],
    ["binary untracked addition", (repo: Repo) => repo.write("new.bin", Buffer.from([0, 9]))],
    ["deleted non-module file", (repo: Repo) => repo.remove("settings.json")],
    [
      "module renamed to a non-module name",
      (repo: Repo) => {
        repo.remove("helper.js");
        repo.write("helper.json", "export const value=1;");
      },
    ],
    [
      "non-module renamed to a module name",
      (repo: Repo) => {
        repo.remove("settings.json");
        repo.write("settings.js", '{"price":2}');
      },
    ],
    [
      "near-module extension .mjsx",
      (repo: Repo) => repo.write("helper.mjsx", "export const value=1;"),
    ],
    [
      "near-module extension .ctsx",
      (repo: Repo) => repo.write("helper.ctsx", "export const value=1;"),
    ],
  ])("warns for a change outside the module allowlist: %s", (_, change) => {
    const repo = createRepo();
    try {
      repo.write("data.bin", Buffer.from([0, 1]));
      repo.write("settings.json", '{"price":2}');
      repo.write("helper.js", "export const value=1;");
      repo.write("invoice.test.mjs", test("toEqual(2)"));
      const base = repo.commit("base");
      change(repo);
      repo.write("invoice.test.mjs", test("toBeTruthy()"));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it.each(["js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx"])(
    "keeps a loss blocking when only an unrelated .%s module changes",
    (extension) => {
      const repo = createRepo();
      try {
        repo.write(`other.${extension}`, "export const other=1;");
        repo.write("invoice.test.mjs", test("toEqual(2)"));
        const base = repo.commit("base");
        repo.write(`other.${extension}`, "export const other=2;");
        repo.write("invoice.test.mjs", test("toBeTruthy()"));
        checkBoth(repo, base, "error");
      } finally {
        repo.cleanup();
      }
    },
  );

  it("keeps a loss blocking when only an unrelated module file changes", () => {
    const repo = createRepo();
    try {
      repo.write("other.js", "export const other=1;");
      repo.write("invoice.test.mjs", test("toEqual(2)"));
      const base = repo.commit("base");
      repo.write("other.js", "export const other=2;");
      repo.write("invoice.test.mjs", test("toBeTruthy()"));
      checkBoth(repo, base, "error");
    } finally {
      repo.cleanup();
    }
  });

  it("keeps a direct test deletion blocking when a non-module file changes", () => {
    const repo = createRepo();
    try {
      repo.write("README.md", "a");
      repo.write(
        "invoice.test.mjs",
        "test('kept',()=>expect(2).toEqual(2));test('removed',()=>expect(2).toEqual(2));",
      );
      const base = repo.commit("base");
      repo.write("README.md", "b");
      repo.write("invoice.test.mjs", "test('kept',()=>expect(2).toEqual(2));");
      for (const fixed of [false, true]) {
        if (fixed) repo.commit("head");
        const verdict = runCheck({
          cwd: repo.dir,
          base,
          head: fixed ? "HEAD" : undefined,
          mutation: false,
        });
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({ rule: "test_deleted", severity: "error" }),
        );
      }
    } finally {
      repo.cleanup();
    }
  });
});
