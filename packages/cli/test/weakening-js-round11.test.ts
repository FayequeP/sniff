import { describe, expect, it } from "vitest";
import { analyzeJsTests } from "../src/weakening/js.js";
import { checkStaticJs } from "./helpers/js-weakening.js";
import { createRepo } from "./helpers/repo.js";

const rules = (findings: ReturnType<typeof analyzeJsTests>) =>
  findings.map(({ rule, severity }) => `${rule}:${severity}`);
const scan = (base: string, head: string) =>
  rules(analyzeJsTests([{ path: "case.test.mjs", base, head }]));
const errors = (results: string[]) => results.filter((result) => result.endsWith(":error"));
const expectAdvisory = (results: string[], rule: string, count?: number) => {
  expect(errors(results)).toEqual([]);
  expect(results).toContain(rule);
  if (count !== undefined)
    expect(results.reduce((total, result) => total + Number(result === rule), 0)).toBe(count);
};
const anchor = "test('anchor',()=>expect(1).toBe(1));";
const literal = (n: number) =>
  `test('case ${n}',()=>{expect.assertions(1);expect(${n}).toBe(${n})});`;
const each = (rows: string, title = "n", api = "test") =>
  `${rows}.forEach((n,i)=>${api}('case '+${title},()=>{expect.assertions(1);expect(n).toBe(n)}));`;
const loop = (rows: string, api = "test") =>
  `for(const n of ${rows})${api}('case '+n,()=>{expect.assertions(1);expect(n).toBe(n)});`;
const helper = (source: string, access = "checks['verify']") =>
  `import * as checks from './${source}.mjs';test('target',async()=>{const cb=${access};await Promise.resolve(2).then(cb);expect(2).toBe(2)});`;
const lookup = (_from: string, path: string) => ({ path, source: "export const verify=n=>n;" });

describe("round-eleven weakening regressions", () => {
  it("pairs runnable literals before duplicate skipped generated rows", () => {
    const base = anchor + loop("[1,2]");
    const skipped = loop("[1,2]", "test.skip");
    expectAdvisory(
      scan(base, anchor + literal(1) + literal(2) + skipped),
      "weakening_unverified:warning",
    );
    expectAdvisory(
      scan(base, anchor + skipped + literal(1) + literal(2)),
      "weakening_unverified:warning",
    );
    expectAdvisory(scan(base, anchor + literal(1) + skipped), "test_skipped:warning", 1);
    expectAdvisory(scan(base, anchor + skipped), "test_skipped:warning", 2);
    const other = (n: number) => `test('other ${n}',()=>expect(${n}).toBe(${n}));`;
    expectAdvisory(scan(base, anchor + other(1) + other(2) + skipped), "test_skipped:warning", 2);
    const moved = analyzeJsTests([
      { path: "table.test.mjs", base, head: anchor + skipped },
      { path: "new.test.mjs", base: null, head: literal(1) + literal(2) },
    ]);
    expectAdvisory(rules(moved), "weakening_unverified:warning");
    const partial = analyzeJsTests([
      { path: "table.test.mjs", base, head: anchor + skipped },
      { path: "new.test.mjs", base: null, head: literal(1) },
    ]);
    expectAdvisory(rules(partial), "test_skipped:warning", 1);
    const group = (suite: string, child: string) =>
      `${suite}('group',()=>{${loop("[1,2]", child)}});`;
    expectAdvisory(
      scan(group("describe", "test"), group("describe.skip", "test.skip")),
      "test_skipped:warning",
      2,
    );
  });

  it("uses the original forEach index, including sparse positions", () => {
    for (const [title, before, after] of [
      ["case 1", "[5]", "[5,8]"],
      ["case 2", "[,5]", "[,5,8]"],
    ] as const) {
      const moved = analyzeJsTests([
        { path: "old.test.mjs", base: `test('${title}',()=>expect(8).toBe(8));`, head: null },
        {
          path: "table.test.mjs",
          base: anchor + each(before, "i"),
          head: anchor + each(after, "i"),
        },
      ]);
      expectAdvisory(rules(moved), "weakening_unverified:warning");
    }
    expectAdvisory(
      scan(anchor + each("[5,8]", "i"), anchor + each("[5,8]", "i", "test.skip")),
      "test_skipped:warning",
      2,
    );
    expectAdvisory(
      scan(anchor + each("[,5,8]", "i"), anchor + each("[,5,8]", "i", "test.skip")),
      "test_skipped:warning",
      2,
    );
    expect(
      scan(anchor + each("[5,8]", "i"), anchor + each("[5,8]", "i", "test.skipIf(flag)")),
    ).toEqual(["weakening_unverified:warning"]);
  });

  it("detects a removed known generated row without mistaking renames or moves", () => {
    const forEach = (rows: string, parameter = "n") =>
      `${rows}.forEach(${parameter}=>test(${parameter},()=>expect(${parameter}.length).toBe(1)));`;
    const forOf = (rows: string, parameter = "n") =>
      `for(const ${parameter} of ${rows})test(${parameter},()=>expect(${parameter}.length).toBe(1));`;
    for (const register of [forEach, forOf]) {
      const before = anchor + register("['a','b']");
      expectAdvisory(scan(before, anchor + register("['a']")), "test_deleted:warning");
      expectAdvisory(
        scan(before, anchor + register("['a','b']", "value")),
        "weakening_unverified:warning",
      );
      expectAdvisory(scan(before, anchor + register("['b','a']")), "weakening_unverified:warning");
    }
    const constant = (rows: string) => `const rows=${rows};${forEach("rows")}`;
    expectAdvisory(
      scan(anchor + constant("['a','b']"), anchor + constant("['a']")),
      "test_deleted:warning",
    );
    const before = anchor + forOf("['a','b']");
    expectAdvisory(scan(before, anchor + forEach("['a','b']")), "weakening_unverified:warning");
    const duplicate = (rows: string) =>
      `import {verify} from './helper.mjs';${rows}.forEach(n=>test('same',()=>verify(n)));`;
    expect(scan(duplicate("[1,2]"), duplicate("[2,1]"))).toEqual(["weakening_unverified:warning"]);
  });

  it("compares assertions on each matched generated row", () => {
    for (const register of [
      (extra: string) => `['a','b'].forEach(n=>test(n,()=>{expect(n.length).toBe(1);${extra}}));`,
      (extra: string) =>
        `for(const n of ['a','b'])test(n,()=>{expect(n.length).toBe(1);${extra}});`,
    ]) {
      const before = anchor + register("expect(n).toBeTruthy();");
      const after = anchor + register("");
      expectAdvisory(scan(before, after), "assertions_removed:warning", 2);
      expectAdvisory(scan(before, `${before}// comment`), "weakening_unverified:warning");
    }
    const conditional = `for(const n of [1,2])test('case '+n,()=>{if(n===1)expect(n).toBe(n);expect(n).toBe(n)});`;
    const direct = `for(const n of [1,2])test('case '+n,()=>{expect(n).toBe(n)});`;
    expect(errors(scan(conditional, direct))).toEqual([]);
    expect(scan(conditional, direct)).toContain("weakening_unverified:warning");
    const early = `for(const n of [1,2])test('case '+n,()=>{expect(n).toBe(n);return;expect(n).toBeTruthy()});`;
    expect(errors(scan(early, direct))).toEqual([]);
    expect(scan(early, direct)).toContain("weakening_unverified:warning");
  });

  it("treats literal each and for rows as parameterized cases", () => {
    for (const api of ["each", "for"]) {
      const table = (rows: string, extra = "") =>
        `test.${api}(${rows})('case %s',n=>{expect(n).toBeTruthy();${extra}});`;
      expect(errors(scan(anchor + table("['a','b']"), anchor + table("['a']")))).toContain(
        "test_deleted:error",
      );
      expectAdvisory(
        scan(anchor + table("['a','b']", "expect(n.length).toBe(1);"), anchor + table("['a','b']")),
        "assertions_removed:warning",
      );
      expect(errors(scan(anchor + table("['a','b']"), anchor + table("['b','a']")))).toEqual([]);
      const generated = `test.${api}([1,2])('case %s',n=>expect(n).toBe(n));`;
      const skipped = `test.skip.${api}([1,2])('case %s',n=>expect(n).toBe(n));`;
      expectAdvisory(
        scan(anchor + generated, anchor + literal(1) + literal(2) + skipped),
        "weakening_unverified:warning",
      );
      expect(errors(scan(anchor + generated, anchor + skipped))).toEqual(["test_skipped:error"]);
      const indexed = (rows: string) => `test.${api}(${rows})('case %#',n=>expect(n).toBe(n));`;
      const moved = analyzeJsTests([
        { path: "old.test.mjs", base: "test('case 1',()=>expect(8).toBe(8));", head: null },
        { path: "table.test.mjs", base: anchor + indexed("[5]"), head: anchor + indexed("[5,8]") },
      ]);
      expectAdvisory(rules(moved), "weakening_unverified:warning");
      const objects = (rows: string, extra = "") =>
        `test.${api}(${rows})('case $name',({name})=>{expect(name).toBeTruthy();${extra}});`;
      expect(
        errors(scan(anchor + objects("[{name:'a'},{name:'b'}]"), anchor + objects("[{name:'a'}]"))),
      ).toContain("test_deleted:error");
      expectAdvisory(
        scan(
          anchor + objects("[{name:'a'},{name:'b'}]", "expect(name.length).toBe(1);"),
          anchor + objects("[{name:'a'},{name:'b'}]"),
        ),
        "assertions_removed:warning",
      );
    }
    const unresolved = "test.each([{a:1}])('case %j',({a})=>expect(a).toBe(1));";
    expect(scan(unresolved, `${unresolved}// comment`)).toEqual(["weakening_unverified:warning"]);
  });

  it("resolves quoted helper keys but not dynamic or shadowed names", () => {
    for (const access of ["checks['verify']", "checks.verify"]) {
      expect(
        rules(
          analyzeJsTests(
            [
              {
                path: "case.test.mjs",
                base: helper("checks", access),
                head: helper("values", access),
              },
            ],
            lookup,
          ),
        ),
      ).toContain("weakening_unverified:warning");
      const same = helper("checks", access);
      expect(
        rules(
          analyzeJsTests(
            [{ path: "case.test.mjs", base: same, head: `${same}// comment` }],
            lookup,
          ),
        ),
      ).toEqual([]);
    }
    const shadowed = (source: string) =>
      `import * as checks from './${source}.mjs';test('target',async(checks)=>{const cb=checks['verify'];await Promise.resolve(2).then(cb);expect(2).toBe(2)});`;
    expect(
      rules(
        analyzeJsTests(
          [{ path: "case.test.mjs", base: shadowed("checks"), head: shadowed("values") }],
          lookup,
        ),
      ),
    ).toEqual([]);
    const dynamic = (source: string) => helper(source, "checks[key]");
    expect(
      rules(
        analyzeJsTests(
          [{ path: "case.test.mjs", base: dynamic("checks"), head: dynamic("values") }],
          lookup,
        ),
      ),
    ).toEqual([]);
  });

  it.each([
    "literal replacement",
    "index move",
    "skip index",
    "row loss",
    "assertion loss",
    "quoted alias",
  ])("checks %s in live and fixed-head repositories", (scenario) => {
    const repo = createRepo();
    try {
      let before: string;
      let after: string;
      if (scenario === "literal replacement") {
        before = anchor + loop("[1,2]");
        after = anchor + literal(1) + literal(2) + loop("[1,2]", "test.skip");
      } else if (scenario === "index move") {
        repo.write("old.test.mjs", "test('case 1',()=>expect(8).toBe(8));");
        before = anchor + each("[5]", "i");
        after = anchor + each("[5,8]", "i");
      } else if (scenario === "skip index") {
        before = anchor + each("[5,8]", "i");
        after = anchor + each("[5,8]", "i", "test.skip");
      } else if (scenario === "row loss") {
        before = `${anchor}['a','b'].forEach(n=>test(n,()=>expect(n).toBeTruthy()));`;
        after = `${anchor}['a'].forEach(n=>test(n,()=>expect(n).toBeTruthy()));`;
      } else if (scenario === "assertion loss") {
        before =
          anchor +
          `['a','b'].forEach(n=>test(n,()=>{expect(n).toBeTruthy();expect(n.length).toBe(1)}));`;
        after = `${anchor}['a','b'].forEach(n=>test(n,()=>{expect(n).toBeTruthy()}));`;
      } else {
        repo.write("checks.mjs", "export const verify=n=>n;");
        repo.write("values.mjs", "export const verify=n=>n;");
        before = helper("checks");
        after = helper("values");
      }
      repo.write("case.test.mjs", before);
      const base = repo.commit("base");
      if (scenario === "index move") repo.remove("old.test.mjs");
      repo.write("case.test.mjs", after);
      repo.commit("head");
      for (const head of [undefined, "HEAD"]) {
        const verdict = checkStaticJs({ cwd: repo.dir, base, head });
        expect(verdict.status).toBe("pass");
        expect(errors(rules(verdict.weakening))).toEqual([]);
        if (scenario === "skip index")
          expect(rules(verdict.weakening)).toContain("test_skipped:warning");
        else if (scenario === "row loss")
          expect(rules(verdict.weakening)).toContain("test_deleted:warning");
        else if (scenario === "assertion loss")
          expect(rules(verdict.weakening)).toContain("assertions_removed:warning");
        else expect(rules(verdict.weakening)).toContain("weakening_unverified:warning");
      }
    } finally {
      repo.cleanup();
    }
  });
});
