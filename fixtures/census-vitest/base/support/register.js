export function register(test, name, body) {
  test(name, body);
}

export function makeRows(values) {
  return values.map((value) => [value]);
}
