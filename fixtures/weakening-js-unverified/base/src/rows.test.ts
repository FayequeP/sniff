import { expect, it } from "vitest";

const allRows = () => [1, 2];
const fewerRows = () => [1];

it.each(allRows())("checks %i", (row) => {
  expect(row).toBeGreaterThan(0);
});
