import { describe, expect, it } from "vitest";
import { add, mul } from "../math";

describe("math helpers", () => {
  it("adds two numbers", () => {
    expect(add(2, 3)).toBe(5);
  });

  it("multiplies", () => {
    expect(mul(2, 3)).toBe(6);
  });
});
