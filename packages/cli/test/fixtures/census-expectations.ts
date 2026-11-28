import type { Verdict } from "../../src/verdict.js";

export const unobservableFixtures = new Set([
  "weakening-js-unverified",
  "weakening-py-clean-refactor",
  "weakening-py-test-deleted",
  "weakening-py-assertion-loosened",
  "weakening-py-assertions-removed",
  "weakening-py-no-assertions",
  "weakening-py-test-skipped",
]);
export const censusExpectations: Record<
  string,
  {
    status: Verdict["status"];
    rules: string[];
    deleted?: string[];
    skipped?: string[];
    focused?: string[];
    assertionDrop?: { test: string; base: number; head: number };
    errorCode?: "census_unverified";
    errorFile?: string;
    headState?: "ok" | "unverified";
  }
> = {
  "py-pytest-strong": { status: "pass", rules: [] },
  "py-pytest-weak": { status: "pass", rules: [] },
  "ts-jest-strong": { status: "pass", rules: [] },
  "ts-out-of-range": { status: "pass", rules: [] },
  "ts-vitest-weak": { status: "pass", rules: [] },
  "weakening-clean-refactor": {
    status: "fail",
    rules: ["test_deleted"],
    deleted: ["math > adds", "math > multiplies"],
  },
  "weakening-js-assertion-loosened": { status: "fail", rules: [] },
  "weakening-js-assertions-removed": {
    status: "fail",
    rules: [],
    assertionDrop: { test: "math > adds", base: 2, head: 1 },
  },
  "weakening-js-no-assertions": { status: "pass", rules: [] },
  "weakening-js-parse-failed": {
    status: "error",
    rules: ["census_unverified"],
    errorCode: "census_unverified",
    errorFile: "src/parse.test.ts",
    headState: "unverified",
  },
  "weakening-js-test-deleted": {
    status: "fail",
    rules: [],
    deleted: ["math > multiplies"],
  },
  "weakening-js-test-file-deleted": {
    status: "fail",
    rules: ["test_deleted"],
    deleted: ["math > adds", "math > divides", "math > multiplies"],
  },
  "weakening-js-test-focused": {
    status: "fail",
    rules: ["test_skipped"],
    skipped: ["math > divides", "math > multiplies"],
    focused: ["math > adds"],
  },
  "weakening-js-test-skipped": {
    status: "fail",
    rules: [],
    skipped: ["math > divides"],
  },
  "weakening-js-unverified": {
    status: "fail",
    rules: ["test_deleted"],
    deleted: ["checks 2"],
  },
  "weakening-py-clean-refactor": {
    status: "fail",
    rules: ["test_deleted"],
    deleted: ["TestAdd::test_commutative", "test_divide_by_zero"],
  },
  "weakening-py-test-file-deleted": {
    status: "fail",
    rules: ["test_deleted"],
    deleted: ["test_add_zero"],
  },
  "weakening-py-test-config-changed": {
    status: "error",
    rules: ["census_unverified"],
    errorCode: "census_unverified",
  },
};
