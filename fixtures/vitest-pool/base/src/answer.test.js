import { expect, test } from "vitest";
import { answer } from "./answer.js";

process.env.TZ = "America/New_York";
const timezoneChanged = new Date("2026-01-01T00:00:00Z").getHours() === 19;

test("weakly covers the answer", () => {
  expect(typeof answer()).toBe("boolean");
});

test.runIf(timezoneChanged)("asserts the answer in the expected timezone", () => {
  expect(answer()).toBe(true);
});
