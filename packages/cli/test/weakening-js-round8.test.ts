import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { analyzeJsTests } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

const rules = (findings: ReturnType<typeof analyzeJsTests>) =>
  findings.map(({ rule, severity }) => ({ rule, severity }));
const warning = { rule: "weakening_unverified", severity: "warning" };
const deletion = { rule: "test_deleted", severity: "error" };
const fileDeletion = { rule: "test_file_deleted", severity: "error" };
const test = (name: string) => `test('${name}',()=>expect(1).toBe(1));`;
const generated = "for(const n of [1])test('generated',()=>expect(n).toBe(1));";

describe("round-eight weakening regressions", () => {
  it("does not let another file's uncertain registrations downgrade a known deletion", () => {
    const deletionFile = {
      path: "cases.test.js",
      base: test("anchor") + test("lost"),
      head: test("anchor"),
    };
    const generatedFile = {
      path: "generated.test.js",
      base: generated,
      head: `${generated}\n// clarify coverage`,
    };
    expect(rules(analyzeJsTests([deletionFile]))).toContainEqual(deletion);
    const findings = analyzeJsTests([deletionFile, generatedFile]);
    expect(rules(findings)).toContainEqual(deletion);
    expect(rules(findings)).toContainEqual(warning);
    expect(
      findings.filter((finding) => finding.severity === "error").map((finding) => finding.file),
    ).toEqual(["cases.test.js"]);

    const deletedFile = { ...deletionFile, head: null };
    expect(rules(analyzeJsTests([deletedFile, generatedFile]))).toContainEqual(fileDeletion);
    const changedGenerator = {
      ...generatedFile,
      head: `${generated}for(const n of [2])test('other',()=>expect(n).toBe(2));`,
    };
    const possibleReplacement = analyzeJsTests([deletionFile, changedGenerator]);
    expect(rules(possibleReplacement)).toContainEqual({
      rule: "test_deleted",
      severity: "warning",
    });
    expect(rules(possibleReplacement)).toContainEqual(warning);
    expect(possibleReplacement.some((finding) => finding.severity === "error")).toBe(false);
  });

  it.each([false, true])(
    "keeps a proven deletion with an unrelated generator in both repository modes (file deleted: %s)",
    (removeFile) => {
      const repo = createRepo();
      try {
        repo.write("cases.test.js", test("anchor") + test("lost"));
        repo.write("generated.test.js", generated);
        const base = repo.commit("base");
        if (removeFile) repo.remove("cases.test.js");
        else repo.write("cases.test.js", test("anchor"));
        repo.write("generated.test.js", `${generated}\n// clarify coverage`);
        repo.commit("head");
        for (const head of [undefined, "HEAD"]) {
          const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
          expect(verdict.status).toBe("fail");
          expect(rules(verdict.weakening)).toContainEqual(removeFile ? fileDeletion : deletion);
          expect(rules(verdict.weakening)).toContainEqual(warning);
        }
      } finally {
        repo.cleanup();
      }
    },
  );

  it("tracks imported helpers passed by reference when their source changes", () => {
    const body = (source: string, call = "await Promise.resolve(2).then(verify)") =>
      `import {verify,expected} from './${source}.mjs';import {expect,test,afterEach} from 'vitest';afterEach(()=>expect.assertions(expected));test('x',async()=>{${call};expect(2).toBe(2)});`;
    const lookup = (_from: string, specifier: string) => ({
      path: specifier,
      source:
        specifier === "./checks.mjs"
          ? "import {expect} from 'vitest';export const verify=n=>expect(n).toBe(2);export const expected=2;"
          : "export const verify=n=>n;export const expected=1;",
    });
    for (const call of [
      "await Promise.resolve(2).then(verify)",
      "await Promise.resolve(2).catch(verify)",
      "invoke(verify)",
    ]) {
      const before = body("checks", call);
      const after = body("values", call);
      expect(
        rules(analyzeJsTests([{ path: "helper.test.mjs", base: before, head: after }], lookup)),
      ).toContainEqual(warning);
      expect(
        rules(
          analyzeJsTests(
            [{ path: "helper.test.mjs", base: before, head: `${before}\n// comment` }],
            lookup,
          ),
        ),
      ).toEqual([]);
    }
    const shadowed = (source: string) =>
      `import {verify} from './${source}.mjs';test('x',async({verify})=>{await Promise.resolve(2).then(verify);expect(2).toBe(2)});`;
    expect(
      rules(
        analyzeJsTests(
          [{ path: "helper.test.mjs", base: shadowed("checks"), head: shadowed("values") }],
          lookup,
        ),
      ),
    ).toEqual([]);
    const namespace = (source: string) =>
      `import * as checks from './${source}.mjs';test('x',async()=>{await Promise.resolve(2).then(checks.verify);expect(2).toBe(2)});`;
    expect(
      rules(
        analyzeJsTests(
          [{ path: "helper.test.mjs", base: namespace("checks"), head: namespace("values") }],
          lookup,
        ),
      ),
    ).toContainEqual(warning);
  });

  it("checks passed helper changes in live and fixed-head repositories", () => {
    const repo = createRepo();
    try {
      repo.write(
        "checks.mjs",
        "import {expect} from 'vitest';export const verify=n=>expect(n).toBe(2);export const expected=2;",
      );
      repo.write("values.mjs", "export const verify=n=>n;export const expected=1;");
      const body = (source: string) =>
        `import {verify,expected} from './${source}.mjs';import {expect,test,afterEach} from 'vitest';afterEach(()=>expect.assertions(expected));test('x',async()=>{await Promise.resolve(2).then(verify);expect(2).toBe(2)});`;
      repo.write("helper.test.mjs", body("checks"));
      const base = repo.commit("base");
      repo.write("helper.test.mjs", body("values"));
      repo.commit("head");
      for (const head of [undefined, "HEAD"]) {
        const findings = runCheck({ cwd: repo.dir, base, head, mutation: false }).weakening;
        expect(rules(findings)).toContainEqual(warning);
        expect(findings.some((finding) => finding.severity === "error")).toBe(false);
      }
    } finally {
      repo.cleanup();
    }
  });
});
