const assert = require("node:assert/strict");

function verify(value) {
  assert.equal(value, 2);
}

module.exports = { verify };
