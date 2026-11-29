import { describe, expect, it } from "vitest";
import { buildVerdict, Verdict } from "../src/verdict.js";
import { analyzeJsTests } from "../src/weakening/js.js";
import { checkStaticJs } from "./helpers/js-weakening.js";
import { createRepo } from "./helpers/repo.js";

function check(base: string, head: string) {
  const weakening = analyzeJsTests([{ path: "example.test.js", base, head }]);
  return {
    status: buildVerdict({ base: null, head: null, weakening, durationMs: 0 }).status,
    findings: weakening.map(({ rule, severity, detail }) => ({ rule, severity, detail })),
  };
}

const target = (body: string) => `test('target',()=>{${body}});`;
const one = "expect(2).toBe(2);";
const verify = "value=>expect(value).toBe(2)";

describe("certainty-based weakening comparisons", () => {
  it("detects a row lost from frozen or length-preserving reordered tables", () => {
    for (const setup of ["Object.freeze(rows);", "rows.sort((a,b)=>a-b);", "rows.reverse();"]) {
      const table = (rows: string) =>
        `const rows=${rows};${setup}test.each(rows)('row %i',n=>expect(n).toBeGreaterThan(0));`;
      expect(check(table("[1,2]"), table("[1]"))).toMatchObject({
        status: "pass",
        findings: [
          { rule: "test_deleted", severity: "warning" },
          { rule: "weakening_unverified", severity: "warning" },
        ],
      });
      expect(check(table("[1,2]"), table("[2,1]"))).toMatchObject({
        status: "pass",
        findings: [{ rule: "weakening_unverified", severity: "warning" }],
      });
    }
    const frozen = (rows: string) =>
      `const rows=Object.freeze(${rows});test.each(rows)('row %i',n=>expect(n).toBeGreaterThan(0));`;
    expect(check(frozen("[1,2]"), frozen("[1]"))).toMatchObject({
      status: "pass",
      findings: [
        { rule: "test_deleted", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
      ],
    });
    const inline = (rows: string) =>
      `const rows=${rows};test.each(Object.freeze(rows))('row %i',n=>expect(n).toBeGreaterThan(0));`;
    expect(check(inline("[1,2]"), inline("[1]"))).toMatchObject({
      status: "pass",
      findings: [
        { rule: "test_deleted", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
      ],
    });
  });

  it("does not confuse an unrelated function parameter with a table binding", () => {
    const file = (rows: string) =>
      `function helper(rows){rows.pop()} const rows=${rows};Object.freeze(rows);test.each(rows)('row %i',n=>expect(n).toBeGreaterThan(0));`;
    expect(check(file("[1,2]"), file("[1]"))).toMatchObject({
      status: "pass",
      findings: [
        { rule: "test_deleted", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
      ],
    });
  });

  it("does not resolve a parameterized table from a shadowed global", () => {
    const file = (rows: string) =>
      `const rows=${rows}; function register(rows){test.each(rows)('case',n=>expect(n).toBe(n))} register([1]);`;
    expect(check(file("[1,2]"), file("[1]")).findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
    ]);
  });

  it("does not resolve a table or callback from an unrelated local scope", () => {
    const table = (body: string) =>
      `import {rows} from './data';function unrelated(){const rows=${body};}test.each(rows)('case',n=>expect(n).toBe(n));`;
    expect(check(table("[1,2]"), table("[1]")).findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
    ]);
    const base = `import {check} from './data';function unrelated(){const check=${verify};}${target(one)}`;
    const head = base.replace(one, "[2].forEach(check);");
    expect(check(base, head).findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
    ]);
  });

  it("does not assume a shadowed Object.freeze preserves a table", () => {
    const file = (rows: string) =>
      `import {Object} from './custom';const rows=Object.freeze(${rows});test.each(rows)('case',n=>expect(n).toBe(n));`;
    expect(check(file("[1,2]"), file("[1]")).findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
    ]);
  });

  it("counts a named local callback the same as an inline callback", () => {
    const inline = target(`expect.assertions(1);[2].forEach(${verify});`);
    const named = target(`expect.assertions(1);const verify=${verify};[2].forEach(verify);`);
    expect(check(inline, named)).toMatchObject({
      status: "pass",
      findings: [{ rule: "weakening_unverified", severity: "warning" }],
    });
    expect(check(named, inline)).toMatchObject({
      status: "pass",
      findings: [{ rule: "weakening_unverified", severity: "warning" }],
    });
    expect(check(named, target("expect.assertions(0);[2].forEach(()=>{});"))).toMatchObject({
      status: "pass",
      findings: [
        { rule: "assertions_removed", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
      ],
    });
  });

  it("proves a callback on an empty const array cannot run", () => {
    const base = target(`expect.assertions(1);${one}`);
    for (const callback of [verify, "check"]) {
      const head = target(
        `expect.assertions(0);const rows=[];const check=${verify};rows.forEach(${callback});`,
      );
      expect(check(base, head)).toMatchObject({
        status: "pass",
        findings: [
          { rule: "assertions_removed", severity: "warning" },
          { rule: "weakening_unverified", severity: "warning" },
        ],
      });
    }
    const populated = target(
      `expect.assertions(1);const rows=[2];const check=${verify};rows.forEach(check);`,
    );
    expect(check(base, populated)).toMatchObject({
      status: "pass",
      findings: [{ rule: "weakening_unverified", severity: "warning" }],
    });
  });

  it("distinguishes a known options factory from a handler factory", () => {
    const options = "const options=()=>({timeout:500});";
    expect(
      check(
        `${options}test('target',options(),()=>{${one}});`,
        `${options}test('target',options());`,
      ),
    ).toMatchObject({
      status: "pass",
      findings: [
        { rule: "test_skipped", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
      ],
    });
    const factory = `const makeTest=()=>()=>{${one}};`;
    expect(
      check(
        `${factory}const fn=makeTest();test('target',fn);`,
        `${factory}test('target',makeTest());`,
      ),
    ).toMatchObject({
      status: "pass",
      findings: [{ rule: "weakening_unverified", severity: "warning" }],
    });
  });

  it("warns when options are unresolved even if the handler is known", () => {
    const file = (options: string) => `test('target',${options},()=>{${one}});`;
    const result = check(file("firstOptions()"), file("secondOptions()"));
    expect(result.findings).toMatchObject([{ rule: "weakening_unverified", severity: "warning" }]);
    expect(result.findings[0]?.detail).toContain("options");
    const maybeSkipped = `test.skip('target',unknownOptions(),()=>{${one}});`;
    expect(check(target(one), maybeSkipped).findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
    ]);
  });

  it("emits one named warning when a table is unknown on either side", () => {
    const file = (rows: string) =>
      `const rows=${rows};test.each(rows)('case',n=>expect(n).toBe(n));`;
    for (const [base, head] of [
      [file("loadRows()"), file("otherRows()")],
      [file("[1,2]"), file("loadRows()")],
      [file("loadRows()"), file("[1,2]")],
    ] as const) {
      const result = check(base, head);
      expect(result.status).toBe("pass");
      expect(result.findings).toMatchObject([
        { rule: "weakening_unverified", severity: "warning" },
      ]);
      expect(result.findings[0]?.detail).toContain("table");
    }
  });

  it("compares known row counts while warning about unresolved row values", () => {
    const file = (rows: string) => `test.each(${rows})('case',n=>expect(n).toBe(n));`;
    expect(check(file("[first,second]"), file("[first,changed]")).findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
    ]);
    expect(check(file("[first,second]"), file("[first]"))).toMatchObject({
      status: "pass",
      findings: [
        { rule: "test_deleted", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
      ],
    });
  });

  it("warns once instead of guessing when a callback or its receiver is unknown", () => {
    const base = target(one);
    const receiver = target(`const rows=loadRows();rows.forEach(${verify});`);
    const fn = target("[2].forEach(importedCheck);");
    for (const head of [receiver, fn]) {
      const result = check(base, head);
      expect(result.status).toBe("pass");
      expect(result.findings).toMatchObject([
        { rule: "weakening_unverified", severity: "warning" },
      ]);
      expect(result.findings[0]?.detail).toContain("callback");
    }
    expect(
      check("test('target',loadHandler());", "test('target',otherHandler());").findings,
    ).toMatchObject([{ rule: "weakening_unverified", severity: "warning" }]);
    const reassigned = target(`let check=${verify};check=()=>{};[2].forEach(check);`);
    expect(check(base, reassigned).findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
    ]);
  });

  it("reports a provable assertion loss even when the base contains unknown callbacks", () => {
    const base = target(`${one}unknownRows.forEach(importedCheck);`);
    const result = check(base, target("work();"));
    expect(result.status).toBe("pass");
    expect(result.findings).toMatchObject([
      { rule: "assertions_removed", severity: "warning" },
      { rule: "weakening_unverified", severity: "warning" },
    ]);
  });

  it("combines unresolved table and callback into one warning per test", () => {
    const file = (fn: string) => `test.each(loadRows())('target',${fn});`;
    const findings = check(file("firstHandler()"), file("secondHandler()")).findings;
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ rule: "weakening_unverified", severity: "warning" });
    expect(findings[0]?.detail).toContain("table");
    expect(findings[0]?.detail).toContain("callback");
  });

  it("does not guess that a registration with an unknown table executed", () => {
    const base = "test.each(loadRows())('target',n=>expect(n).toBe(n));";
    const result = check(base, "const changed = true;");
    expect(result.status).toBe("pass");
    expect(result.findings).toMatchObject([{ rule: "weakening_unverified", severity: "warning" }]);
  });

  it("does not infer deleted children from an unresolved suite callback", () => {
    const base = `describe('suite',()=>{${target(one)}});`;
    const head = "describe('suite',makeSuite());";
    expect(check(base, head).findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
    ]);
    expect(check(head, base).findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
    ]);
  });

  it("warns instead of guessing whether a conditional skip runs", () => {
    const base = target(one);
    const head = base.replace("test(", "test.skipIf(platform)(");
    const result = check(base, head);
    expect(result.status).toBe("pass");
    expect(result.findings).toMatchObject([{ rule: "weakening_unverified", severity: "warning" }]);
    expect(result.findings[0]?.detail).toContain("conditional skip");
  });

  it("warns rather than guessing how repeated dynamic tables pair", () => {
    const suite = (rows: string) =>
      `describe.each(${rows})('same %i',n=>{test('ok',()=>expect(n).toBeDefined())});`;
    const prefix = "const a=1,b=2,c=3,d=4;";
    const base = prefix + suite("[a,b]") + suite("[c]");
    const reordered = prefix + suite("[c]") + suite("[a,b]");
    const same = check(base, reordered);
    expect(same.status).toBe("pass");
    expect(same.findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
      { rule: "weakening_unverified", severity: "warning" },
    ]);
    const lost = check(
      prefix + suite("[a,b]") + suite("[c,d]"),
      prefix + suite("[a]") + suite("[c,d]"),
    );
    expect(lost.status).toBe("pass");
    expect(lost.findings).toMatchObject([
      {
        rule: "test_deleted",
        severity: "warning",
        detail: "parameterized rows fell from 4 to 3 across repeated registrations",
      },
      { rule: "weakening_unverified", severity: "warning" },
      { rule: "weakening_unverified", severity: "warning" },
    ]);
  });

  it("compares a directly invoked wrapper and warns when test registration escapes", () => {
    const definition = (extra: string) =>
      `import {test} from 'vitest';function register(test){test('kept',()=>expect(2).toBe(2));${extra}}register(test);`;
    const before = definition("test('removed',()=>expect(2).toBe(2));");
    const after = definition("");
    expect(check(before, after)).toMatchObject({
      status: "pass",
      findings: [
        { rule: "test_deleted", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
      ],
    });
    expect(check(after, after).findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
    ]);
    expect(check(after, before)).toMatchObject({
      status: "pass",
      findings: [
        { rule: "weakening_unverified", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
      ],
    });
    const unknown = "import {test} from 'vitest';externalRegister(test);";
    expect(check(unknown, unknown).findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
    ]);
    expect(check(before, unknown).findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
      { rule: "weakening_unverified", severity: "warning" },
      { rule: "weakening_unverified", severity: "warning" },
    ]);
    const conditional =
      "function register(test){if (flag) test('target',()=>expect(2).toBe(2));}register(test);";
    expect(check(conditional, conditional).findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
    ]);
    for (const wrapped of [
      "const alias=test;externalRegister(alias);",
      "externalRegister?.(test);",
      "new ExternalRegister(test);",
      "externalRegister(...[test]);",
    ]) {
      expect(check(wrapped, wrapped).findings).toMatchObject([
        { rule: "weakening_unverified", severity: "warning" },
      ]);
    }
    const localRunner = (extra: string) =>
      `function test(name,fn){}function register(test){test('kept',()=>expect(2).toBe(2));${extra}}register(test);`;
    expect(
      check(localRunner("test('removed',()=>expect(2).toBe(2));"), localRunner("")).findings,
    ).toMatchObject([{ rule: "weakening_unverified", severity: "warning" }]);
    const typed = "import {test} from 'vitest';externalRegister(test as unknown);";
    expect(analyzeJsTests([{ path: "example.test.ts", base: typed, head: typed }])).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
    ]);
    expect(
      check("function register(test){test('target',()=>expect(2).toBe(2));}", "").findings,
    ).toEqual([]);
  });

  it("does not trust options objects after a property write or escape", () => {
    const test = (options: string) => `test('target',${options},()=>expect(2).toBe(2));`;
    const run = (setup: string, options = "opts") => `${setup}${test(options)}`;
    const before = run("const opts={skip:true};opts.skip=false;", "{skip:false}");
    const after = run("const opts={skip:true};opts.skip=false;");
    const unchanged = run("const opts={skip:false};");
    for (const [base, head] of [
      [before, after],
      [unchanged, run("const opts={skip:false};opts.skip=true;")],
      [unchanged, run("const opts={skip:false};mutate(opts);")],
      [unchanged, run("const opts={skip:false};mutate?.(opts);")],
      [unchanged, run("const opts={skip:false};new Mutator(opts);")],
      [unchanged, run("const opts={skip:false};if (flag) mutate(opts);")],
      [unchanged, run("const opts={skip:false};({value:opts.skip}=source);")],
      [unchanged, run("const opts={skip:false};const alias=opts;alias.skip=true;")],
      [
        run("const opts={skip:false};const options=()=>opts;", "options()"),
        run("const opts={skip:false};const options=()=>opts;opts.skip=true;", "options()"),
      ],
    ] as const) {
      expect(check(base, head).findings).toMatchObject([
        { rule: "weakening_unverified", severity: "warning" },
      ]);
    }
    expect(check(unchanged, `${unchanged}opts.skip=true;`)).toMatchObject({
      status: "pass",
      findings: [{ rule: "weakening_unverified", severity: "warning" }],
    });
  });

  it("counts an unreassigned local let helper and warns when it is reassigned", () => {
    const before = target("expect.assertions(1);expect(1).toBe(1)");
    const helper = target("expect.assertions(1);let verify=()=>expect(1).toBe(1);verify()");
    expect(check(before, helper)).toMatchObject({
      status: "pass",
      findings: [{ rule: "weakening_unverified", severity: "warning" }],
    });
    expect(
      check(
        before,
        target("expect.assertions(1);const check=()=>expect(1).toBe(1);let verify=check;verify()"),
      ),
    ).toMatchObject({
      status: "pass",
      findings: [{ rule: "weakening_unverified", severity: "warning" }],
    });
    expect(
      check(before, target("expect.assertions(1);let verify=importedCheck;verify()")).findings,
    ).toMatchObject([{ rule: "weakening_unverified", severity: "warning" }]);
    for (const replacement of [
      "verify=other;verify()",
      "({verify}=source);verify()",
      "for(verify of checks){}verify()",
    ]) {
      expect(check(before, helper.replace("verify()", replacement)).findings).toMatchObject([
        { rule: "weakening_unverified", severity: "warning" },
      ]);
    }
    expect(check(helper, target("expect.assertions(0);let verify=()=>{};verify()"))).toMatchObject({
      status: "pass",
      findings: [
        { rule: "assertions_removed", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
      ],
    });
  });

  it("does not compare source offsets across deferred registrations", () => {
    const options = (value: string) =>
      `let opts={skip:true};function register(){test('x',${value},()=>expect(1).toBe(1))}opts.skip=false;register();`;
    const table = (rows: string, tail: string) =>
      `let rows=${rows};describe('s',()=>{test.each(rows)('row %i',x=>expect(x).toBeGreaterThan(0))});${tail}`;
    for (const [base, head] of [
      [options("{skip:false}"), options("opts")],
      [table("[1,2]", ""), table("[1]", "rows.push(2);")],
    ] as const) {
      expect(check(base, head).findings).toMatchObject([
        { rule: "weakening_unverified", severity: "warning" },
      ]);
    }
    const direct = (rows: string) =>
      `let rows=${rows};test.each(rows)('row %i',x=>expect(x).toBeGreaterThan(0));rows.push(3);`;
    expect(check(direct("[1,2]"), direct("[1]"))).toMatchObject({
      status: "pass",
      findings: [
        { rule: "test_deleted", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
      ],
    });
  });

  it("does not treat non-runner imports or requires as test registrations", () => {
    const predicate = (moved: boolean) =>
      `import {test as it,expect} from 'vitest';import {test,log} from './rules.mjs';import * as rules from './rules.mjs';function register(test){test('shape',()=>true);${moved ? "" : "test('number',()=>true);"}}register(test);${moved ? "rules.test('number',()=>true);" : ""}it('anchor',()=>expect(log).toEqual(['shape','number']));`;
    const predicateResult = check(predicate(false), predicate(true));
    expect(predicateResult.status).toBe("pass");
    const findings = predicateResult.findings;
    expect(findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
      { rule: "weakening_unverified", severity: "warning" },
    ]);
    expect(findings.some((finding) => finding.severity === "error")).toBe(false);
    const requireCase = (extra: string) =>
      `const {test}=require('./rules');function register(test){test('kept',()=>true);${extra}}register(test);`;
    expect(check(requireCase("test('removed',()=>true);"), requireCase("")).findings).toMatchObject(
      [{ rule: "weakening_unverified", severity: "warning" }],
    );
    expect(
      check(requireCase("test('removed',()=>true);"), requireCase("")).findings.some(
        (finding) => finding.severity === "error",
      ),
    ).toBe(false);
    const dynamic = (extra: string) =>
      `const {test}=require(moduleName);function register(test){test('kept',()=>true);${extra}}register(test);`;
    const dynamicResult = check(dynamic("test('removed',()=>true);"), dynamic(""));
    expect(dynamicResult.status).toBe("pass");
    expect(dynamicResult.findings).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
    ]);
    expect(
      check(dynamic("test('removed',()=>true);"), dynamic("")).findings.some(
        (finding) => finding.severity === "error",
      ),
    ).toBe(false);
    const nested = (extra: string) =>
      `function unrelated(){const {test}=require('./rules');test('not a case',()=>true)}test('kept',()=>expect(2).toBe(2));${extra}`;
    expect(
      check(nested("test('removed',()=>expect(2).toBe(2));"), nested("")).findings,
    ).toContainEqual(expect.objectContaining({ rule: "test_deleted", severity: "error" }));
    const runner = (extra: string) =>
      `const {test}=require('vitest');function register(test){test('kept',()=>expect(2).toBe(2));${extra}}register(test);`;
    expect(check(runner("test('removed',()=>expect(2).toBe(2));"), runner(""))).toMatchObject({
      status: "pass",
      findings: [
        { rule: "test_deleted", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
      ],
    });
    const alias = (extra: string) =>
      `const {"test":caseIt}=require('vitest');caseIt('kept',()=>expect(2).toBe(2));${extra}`;
    expect(check(alias("caseIt('removed',()=>expect(2).toBe(2));"), alias(""))).toMatchObject({
      status: "pass",
      findings: [
        { rule: "test_deleted", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
        { rule: "weakening_unverified", severity: "warning" },
      ],
    });
  });

  it.each([
    [
      target(`expect.assertions(1);[2].forEach(${verify});`),
      target(`expect.assertions(1);const verify=${verify};[2].forEach(verify);`),
      ["weakening_unverified:warning"],
    ],
    [
      target(`expect.assertions(1);${one}`),
      target(`expect.assertions(0);const rows=[];rows.forEach(${verify});`),
      ["assertions_removed:warning", "weakening_unverified:warning"],
    ],
    [
      "const rows=[1,2];Object.freeze(rows);test.each(rows)('row %i',n=>expect(n).toBeGreaterThan(0));",
      "const rows=[1];Object.freeze(rows);test.each(rows)('row %i',n=>expect(n).toBeGreaterThan(0));",
      ["test_deleted:warning", "weakening_unverified:warning"],
    ],
    [
      `const options=()=>({timeout:500});test('target',options(),()=>{${one}});`,
      "const options=()=>({timeout:500});test('target',options());",
      ["test_skipped:warning", "weakening_unverified:warning"],
    ],
    [target(one), target("unknownRows.forEach(importedCheck);"), ["weakening_unverified:warning"]],
    [
      "function register(test){test('kept',()=>expect(2).toBe(2));test('removed',()=>expect(2).toBe(2));}register(test);",
      "function register(test){test('kept',()=>expect(2).toBe(2));}register(test);",
      [
        "test_deleted:warning",
        "weakening_unverified:warning",
        "weakening_unverified:warning",
        "weakening_unverified:warning",
      ],
    ],
    [
      "const opts={skip:true};opts.skip=false;test('target',{skip:false},()=>expect(2).toBe(2));",
      "const opts={skip:true};opts.skip=false;test('target',opts,()=>expect(2).toBe(2));",
      ["weakening_unverified:warning"],
    ],
    [
      target("expect.assertions(1);expect(1).toBe(1)"),
      target("expect.assertions(1);let verify=()=>expect(1).toBe(1);verify()"),
      ["weakening_unverified:warning"],
    ],
    [
      "let opts={skip:true};function register(){test('x',{skip:false},()=>expect(1).toBe(1))}opts.skip=false;register();",
      "let opts={skip:true};function register(){test('x',opts,()=>expect(1).toBe(1))}opts.skip=false;register();",
      ["weakening_unverified:warning"],
    ],
    [
      "let rows=[1,2];describe('s',()=>{test.each(rows)('row %i',x=>expect(x).toBeGreaterThan(0))});",
      "let rows=[1];describe('s',()=>{test.each(rows)('row %i',x=>expect(x).toBeGreaterThan(0))});rows.push(2);",
      ["weakening_unverified:warning"],
    ],
    [
      "import {test as it,expect} from 'vitest';import {test,log} from './rules.mjs';import * as rules from './rules.mjs';function register(test){test('shape',()=>true);test('number',()=>true);}register(test);it('anchor',()=>expect(log).toEqual(['shape','number']));",
      "import {test as it,expect} from 'vitest';import {test,log} from './rules.mjs';import * as rules from './rules.mjs';function register(test){test('shape',()=>true);}register(test);rules.test('number',()=>true);it('anchor',()=>expect(log).toEqual(['shape','number']));",
      ["weakening_unverified:warning", "weakening_unverified:warning"],
    ],
  ])("checks the review case %# in live and fixed-head modes", (baseText, headText, rules) => {
    const repo = createRepo();
    try {
      repo.write("example.test.js", baseText);
      const base = repo.commit("base");
      repo.write("example.test.js", headText);
      repo.commit("head");
      for (const head of [undefined, "HEAD"]) {
        const verdict = checkStaticJs({ cwd: repo.dir, base, head });
        expect(Verdict.safeParse(verdict).success).toBe(true);
        expect(verdict.status).toBe("pass");
        expect(verdict.weakening.map(({ rule, severity }) => `${rule}:${severity}`)).toEqual(rules);
      }
    } finally {
      repo.cleanup();
    }
  });
});
