import { describe, expect, it } from "vitest";
import { classify } from "./classify";

describe("classify", () => {
  it("rejects scores outside 0..100", () => {
    expect(() => classify(-1)).toThrow(new RangeError("score must be between 0 and 100"));
    expect(() => classify(101)).toThrow(new RangeError("score must be between 0 and 100"));
  });

  it("accepts both ends of the range", () => {
    expect(classify(0)).toBe("low");
    expect(classify(100)).toBe("high");
  });

  it("puts each boundary in the upper band", () => {
    expect(classify(80)).toBe("high");
    expect(classify(79)).toBe("medium");
    expect(classify(50)).toBe("medium");
    expect(classify(49)).toBe("low");
  });
});
