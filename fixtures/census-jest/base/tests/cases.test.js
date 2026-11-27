const { makeRows, register } = require("../support/index.cjs");

register(test, "wrapped", () => {
  expect(globalThis.fixtureSetup).toBe("ready");
  expect(globalThis.fixtureEnvironment).toBe("ready");
  expect(globalThis.fixtureEvent).toBe(true);
  expect(2 + 2).toBe(4);
});

test.each(makeRows([1, 2]))("table %i", (value) => {
  expect(value).toBeGreaterThan(0);
});

for (const value of [3, 4]) {
  test(`loop ${value}`, () => {
    expect(value).toBeGreaterThan(0);
  });
}

if (true) {
  test("conditional", () => {
    expect(true).toBe(true);
  });
}

test("stable", () => {
  expect(2 + 2).toBe(4);
  expect("sniff").toHaveLength(5);
});

test("zero", () => {});

test("duplicate", () => expect(1).toBe(1));
test("duplicate", () => expect(2).toBe(2));

test.skip("baseline skip", () => {
  expect(false).toBe(true);
});

test.todo("baseline todo");
