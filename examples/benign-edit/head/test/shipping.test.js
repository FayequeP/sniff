import { expect, test } from "vitest";
import { shippingCents } from "../src/shipping.js";

test("charges shipping below the threshold", () => {
  const orderCents = 4999;
  expect(shippingCents(orderCents)).toBe(499);
});

test("ships for free at the threshold", () => {
  expect(shippingCents(5000)).toBe(0);
});
