const assert = require("node:assert/strict");
const { add } = require("../src/add");

describe("addition", function () {
  let ready = false;

  before(function () {
    ready = true;
  });

  beforeEach(function () {
    assert.equal(ready, true);
  });

  afterEach(function () {
    assert.equal(ready, true);
  });

  after(function () {
    ready = false;
  });

  it("adds positive numbers", function () {
    assert.equal(add(2, 3), 5);
  });

  it("adds negative numbers", function () {
    assert.equal(add(-2, 1), -1);
  });

  it.skip("pending example", function () {
    assert.equal(add(1, 1), 2);
  });
});
