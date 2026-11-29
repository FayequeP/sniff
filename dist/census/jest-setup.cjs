if (typeof globalThis.__sniffCensusObserveAssertions !== "function") {
  throw new Error("Jest census environment was not installed");
}
globalThis.__sniffCensusObserveAssertions();
