import { describe, expect, it } from "vitest";
import { classify } from "./classify";

describe("classify", () => {
  it("returns a grade", () => {
    expect(classify(90)).toBeDefined();
    expect(classify(10)).toBeDefined();
  });
});
