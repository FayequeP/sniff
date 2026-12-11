import { describe, expect, it } from "vitest";
import { buildVerdict } from "../src/verdict.js";
import { analyzeJsTests } from "../src/weakening/js.js";

const file = (body: string) =>
  `describe("cart", () => {\n  it("lists items", () => {\n    const items = list();\n    const total = sum(items);\n    ${body.replaceAll("\n", "\n    ")}\n  });\n});\n`;

const analyze = (before: string, after: string) =>
  analyzeJsTests([{ path: "src/cart.test.ts", base: file(before), head: file(after) }]);

const check = (before: string, after: string) => {
  const weakening = analyze(before, after);
  return {
    status: buildVerdict({ base: null, head: null, weakening, durationMs: 0 }).status,
    loosened: weakening
      .filter((finding) => finding.rule === "assertion_loosened")
      .map(({ severity, detail }) => `${severity}: ${detail}`),
  };
};

const MEMBER =
  "possible loosening: an exact equality became a membership or containment check on the same subject";
const COUNT =
  "possible loosening: an exact count became a lower bound or non-empty check on the same subject";
const RANGE =
  "possible loosening: an exact numeric equality became a range check on the same subject";
const TOLERANCE =
  "possible loosening: the stated tolerance of an approximate equality on the same subject grew";
const SWALLOW =
  "possible loosening: an assertion moved into a try block whose handler may swallow its failure";
const PATTERNS = [MEMBER, COUNT, RANGE, TOLERANCE, SWALLOW];

describe("assertion_loosened patterns in JavaScript", () => {
  it.each([
    [
      "toEqual to toContain",
      "expect(items).toEqual([1, 2]);",
      "expect(items).toContain(1);",
      MEMBER,
    ],
    [
      "toEqual to toContainEqual",
      "expect(items).toEqual([{ id: 1 }]);",
      "expect(items).toContainEqual({ id: 1 });",
      MEMBER,
    ],
    [
      "toBe to toMatch with a substring",
      'expect(total.label).toBe("3 items");',
      'expect(total.label).toMatch("items");',
      MEMBER,
    ],
    [
      "toEqual to arrayContaining",
      "expect(items).toEqual([1, 2]);",
      "expect(items).toEqual(expect.arrayContaining([1]));",
      MEMBER,
    ],
    [
      "toEqual to objectContaining",
      "expect(total).toEqual({ count: 3, sum: 6 });",
      "expect(total).toEqual(expect.objectContaining({ count: 3 }));",
      MEMBER,
    ],
    [
      "chai equal to include",
      "expect(items).to.deep.equal([1, 2]);",
      "expect(items).to.include(1);",
      MEMBER,
    ],
    [
      "toEqual to stringContaining",
      'expect(total.label).toEqual("3 items");',
      'expect(total.label).toEqual(expect.stringContaining("items"));',
      MEMBER,
    ],
    [
      "chai deepEqual to include",
      "assert.deepEqual(items, [1, 2]);",
      "assert.include(items, 1);",
      MEMBER,
    ],
    [
      "toHaveLength to length > 0",
      "expect(items).toHaveLength(3);",
      "expect(items.length).toBeGreaterThan(0);",
      COUNT,
    ],
    [
      "toHaveLength to length >= k",
      "expect(items).toHaveLength(3);",
      "expect(items.length).toBeGreaterThanOrEqual(2);",
      COUNT,
    ],
    [
      "toHaveLength to not.toHaveLength(0)",
      "expect(items).toHaveLength(3);",
      "expect(items).not.toHaveLength(0);",
      COUNT,
    ],
    [
      "toHaveLength to toBeTruthy",
      "expect(items).toHaveLength(3);",
      "expect(items).toBeTruthy();",
      COUNT,
    ],
    [
      "chai lengthOf to isNotEmpty",
      "assert.lengthOf(items, 3);",
      "assert.isNotEmpty(items);",
      COUNT,
    ],
    [
      "chai lengthOf to isAbove",
      "assert.lengthOf(items, 3);",
      "assert.isAbove(items.length, 0);",
      COUNT,
    ],
    [
      "chai expect lengthOf to not.empty",
      "expect(items).to.have.lengthOf(3);",
      "expect(items).to.not.be.empty;",
      COUNT,
    ],
    [
      "toBe to toBeGreaterThanOrEqual",
      "expect(total.count).toBe(3);",
      "expect(total.count).toBeGreaterThanOrEqual(3);",
      RANGE,
    ],
    ["toBe to not.toBe", "expect(total.count).toBe(3);", "expect(total.count).not.toBe(0);", RANGE],
    [
      "strictEqual to notStrictEqual",
      "assert.strictEqual(total.count, 3);",
      "assert.notStrictEqual(total.count, 0);",
      RANGE,
    ],
    [
      "toBeCloseTo digits shrink",
      "expect(total.mean).toBeCloseTo(1.5, 5);",
      "expect(total.mean).toBeCloseTo(1.5, 1);",
      TOLERANCE,
    ],
    [
      "toBeCloseTo default to fewer digits",
      "expect(total.mean).toBeCloseTo(1.5);",
      "expect(total.mean).toBeCloseTo(1.5, 1);",
      TOLERANCE,
    ],
    [
      "chai closeTo delta grows",
      "assert.closeTo(total.mean, 1.5, 0.01);",
      "assert.closeTo(total.mean, 1.5, 0.5);",
      TOLERANCE,
    ],
    [
      "expect swallowed by catch",
      "expect(total.count).toBe(3);",
      "try {\n  expect(total.count).toBe(3);\n} catch {}",
      SWALLOW,
    ],
    [
      "assert swallowed by catch",
      "assert.equal(total.count, 3);",
      "try {\n  assert.equal(total.count, 3);\n} catch (error) {\n  console.log(error);\n}",
      SWALLOW,
    ],
  ])("warns when %s", (_, before, after, detail) => {
    expect(check(before, after)).toEqual({ status: "pass", loosened: [`warning: ${detail}`] });
  });

  it.each([
    [
      "toEqual becomes toStrictEqual",
      "expect(items).toEqual([1, 2]);",
      "expect(items).toStrictEqual([1, 2]);",
    ],
    ["the subject changes", "expect(items).toEqual([1, 2]);", "expect(list()).toContain(1);"],
    [
      "the count subject changes",
      "expect(items).toHaveLength(3);",
      "expect(total.rows.length).toBeGreaterThan(0);",
    ],
    [
      "the bound excludes the old value",
      "expect(total.count).toBe(3);",
      "expect(total.count).toBeGreaterThan(5);",
    ],
    [
      "the exact check stays",
      "expect(items).toHaveLength(3);",
      "expect(items).toHaveLength(3);\nexpect(items.length).toBeGreaterThan(0);",
    ],
    [
      "the weaker check already existed",
      "expect(items).toHaveLength(3);\nexpect(items).toContain(1);",
      "expect(items).toContain(1);",
    ],
    [
      "an empty count becomes truthy",
      "expect(items).toHaveLength(0);",
      "expect(items).toBeTruthy();",
    ],
    [
      "the tolerance narrows",
      "expect(total.mean).toBeCloseTo(1.5, 1);",
      "expect(total.mean).toBeCloseTo(1.5, 5);",
    ],
    [
      "the approximated value changes",
      "expect(total.mean).toBeCloseTo(1.5, 5);",
      "expect(total.mean).toBeCloseTo(2.5, 1);",
    ],
    [
      "the catch rethrows",
      "expect(total.count).toBe(3);",
      "try {\n  expect(total.count).toBe(3);\n} catch (error) {\n  throw error;\n}",
    ],
    [
      "the assertion was already swallowed",
      "try {\n  expect(total.count).toBe(3);\n} catch {}",
      "try {\n  expect(total.count).toBe(3);\n} catch {}\nexpect(items).toBeDefined();",
    ],
  ])("adds no pattern warning when %s", (_, before, after) => {
    const { loosened } = check(before, after);
    for (const detail of PATTERNS) expect(loosened.join("\n")).not.toContain(detail);
  });

  it.each([
    [
      "toStrictEqual to toMatchObject",
      "expect(total).toStrictEqual({ count: 3 });",
      "expect(total).toMatchObject({ count: 3 });",
    ],
    [
      "toBe to membership in a set",
      'expect(total.state).toBe("ok");',
      'expect(["ok", "pending"]).toContain(total.state);',
    ],
    [
      "toHaveBeenCalledTimes to toHaveBeenCalled",
      "expect(list).toHaveBeenCalledTimes(2);",
      "expect(list).toHaveBeenCalled();",
    ],
    [
      "toBe to toBeTruthy on a length",
      "expect(items.length).toBe(3);",
      "expect(items.length).toBeTruthy();",
    ],
  ])("keeps the matcher rule's single finding when it already reports %s", (_, before, after) => {
    const loosened = analyze(before, after).filter(
      (finding) => finding.rule === "assertion_loosened",
    );
    expect(loosened).toHaveLength(1);
    expect(PATTERNS).not.toContain(loosened[0]?.detail);
  });

  it("lists every matched pattern in one warning", () => {
    expect(
      check(
        'assert.lengthOf(items, 3);\nassert.deepEqual(total.tags, ["a", "b"]);',
        'assert.isNotEmpty(items);\nassert.include(total.tags, "a");',
      ),
    ).toEqual({ status: "pass", loosened: [`warning: ${MEMBER}; ${COUNT}`] });
  });
});
