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
