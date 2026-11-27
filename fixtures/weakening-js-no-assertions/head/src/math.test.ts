import { describe, expect, it } from "vitest";
import { add, div, mul } from "./math";

describe("math", () => {
  it("adds", () => {
    expect(add(2, 3)).toBe(5);
    expect(add(-1, 1)).toBe(0);
  });

  it("multiplies", () => {
    expect(mul(2, 3)).toBe(6);
  });

  it("multiplies by zero", () => {
    mul(2, 0);
  });

  it("divides", () => {
    expect(div(6, 3)).toBe(2);
    expect(() => div(1, 0)).toThrow("division by zero");
  });
});
