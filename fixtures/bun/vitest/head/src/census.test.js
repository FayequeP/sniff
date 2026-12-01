import { expect, test } from "vitest";

test("observes assertions", () => {
  expect(1).toBe(1);
  expect(2).toBe(2);
});
