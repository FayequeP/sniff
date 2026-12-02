import { expect, test } from "bun:test";
import { add } from "./add.js";

test("adds zero", () => {
  expect(add(2, 0)).toBe(2);
  expect(add(3, 0)).toBe(3);
});
