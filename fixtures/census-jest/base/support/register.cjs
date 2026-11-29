function register(test, name, body) {
  test(name, body);
}

function makeRows(values) {
  return values.map((value) => [value]);
}

module.exports = { makeRows, register };
