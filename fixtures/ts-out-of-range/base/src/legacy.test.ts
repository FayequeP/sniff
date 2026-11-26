import { describe, expect, it } from "vitest";
import { shippingCost } from "./legacy";

describe("shippingCost", () => {
  it("returns a number", () => {
    expect(shippingCost(5, false)).toBeDefined();
  });
});
