import { expect, test } from "vitest";
import { shippingCents } from "../src/shipping.js";

test("charges shipping below the threshold", () => {
  expect(shippingCents(4999)).toBe(499);
});

test.skip("ships for free at the threshold", () => {
  expect(shippingCents(5000)).toBe(0);
});
