import { describe, expect, it } from "vitest";
import { classify } from "./classify";

describe("classify", () => {
  it("splits at 80", () => {
    expect(classify(80)).toBe("high");
    expect(classify(79)).toBe("low");
  });
});
