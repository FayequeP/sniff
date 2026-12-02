const { add } = require("./add.cjs");

test("adds zero", () => {
  expect(add(2, 0)).toBe(4);
});
