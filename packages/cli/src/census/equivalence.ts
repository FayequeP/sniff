import type { AnyCensusCase } from "./types.js";

export interface NativeTest {
  file: string;
  identity: string;
  status: "passed" | "failed" | "skipped" | "todo";
  line: number | null;
  assertions: number | null;
}

export interface NativeObservation {
  tests: NativeTest[];
  files: Map<string, number>;
  fileErrors: Set<string>;
  loaded?: Map<string, number>;
  failed: boolean;
  exit: number | null;
}

type Comparable = Pick<NativeTest, "file" | "identity" | "status" | "line" | "assertions">;

function byIdentity(tests: Comparable[], file: string): Map<string, Comparable[]> {
  const groups = new Map<string, Comparable[]>();
  for (const test of tests) {
    if (test.file !== file) continue;
    const group = groups.get(test.identity) ?? [];
    group.push(test);
    groups.set(test.identity, group);
  }
  return groups;
}

function compareGroup(
  census: Comparable[],
  native: Comparable[],
): "status" | "count" | "ambiguous" | null {
  if (census.length !== native.length) return "status";
  const all = [...census, ...native];
  const lined = all.every((test) => test.line !== null);
  if (!lined && census.length > 1 && new Set(all.map((test) => test.status)).size > 1)
    return "ambiguous";
  const key = (test: Comparable) => (lined ? `${test.line}\0${test.status}` : test.status);
  const buckets = new Map<string, [Comparable[], Comparable[]]>();
  for (const [side, tests] of [census, native].entries()) {
    for (const test of tests) {
      const bucket = buckets.get(key(test)) ?? [[], []];
      bucket[side]?.push(test);
      buckets.set(key(test), bucket);
    }
  }
  let result: "count" | "ambiguous" | null = null;
  const known = (tests: Comparable[]) =>
    tests.flatMap((test) => (test.assertions === null ? [] : [test.assertions]));
  for (const [ours, theirs] of buckets.values()) {
    if (ours.length !== theirs.length) return "status";
    const left = known(ours);
    const right = known(theirs);
    if (!left.length || !right.length || new Set([...left, ...right]).size <= 1) continue;
    if (ours.length === 1) result = "count";
    else result ??= "ambiguous";
  }
  return result;
}

export function compareNative(
  files: readonly string[],
  census: readonly AnyCensusCase[],
  native: NativeObservation,
): string | null {
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const missing = files.filter((file) => {
    const count = native.files.get(file) ?? 0;
    if (count === 1) return false;
    return !(
      count === 0 &&
      native.loaded?.get(file) === 1 &&
      !census.some((test) => test.file === file)
    );
  });
  if (missing.length)
    return `the project's test command did not run ${plural(missing.length, "selected test file")} exactly once under Sniff's observation (${missing.join(", ")})`;
  const broken = files.filter((file) => native.fileErrors.has(file));
  if (broken.length) return `the project's test command could not run ${broken.join(", ")}`;
  const ours: Comparable[] = census.map((test) => ({
    file: test.file,
    identity: test.identity ?? JSON.stringify([test.name]),
    status: test.status,
    line: test.line,
    assertions: test.assertions,
  }));
  for (const file of files) {
    const left = byIdentity(ours, file);
    const right = byIdentity(native.tests, file);
    let differing = 0;
    let counts = 0;
    let ambiguous = 0;
    for (const identity of new Set([...left.keys(), ...right.keys()])) {
      const outcome = compareGroup(left.get(identity) ?? [], right.get(identity) ?? []);
      if (outcome === "status") differing++;
      else if (outcome === "count") counts++;
      else if (outcome === "ambiguous") ambiguous++;
    }
    if (differing)
      return `${plural(differing, "test")} in ${file} ran differently under the project's test command than in Sniff's census`;
    if (counts)
      return `${plural(counts, "test")} in ${file} counted different assertions under the project's test command than in Sniff's census`;
    if (ambiguous)
      return `${plural(ambiguous, "repeated test title")} in ${file} could not be matched unambiguously between the project's test command and Sniff's census`;
  }
  if (native.exit !== 0 && !native.failed)
    return "the project's test command failed outside the test runs Sniff observed";
  return null;
}
