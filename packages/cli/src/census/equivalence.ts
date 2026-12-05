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

function sameStatuses(census: Comparable[], native: Comparable[]): boolean {
  if (census.length !== native.length) return false;
  const lined = [...census, ...native].every((test) => test.line !== null);
  const key = (test: Comparable) => (lined ? `${test.line}\0${test.status}` : test.status);
  const left = census.map(key).sort();
  const right = native.map(key).sort();
  return left.every((value, index) => value === right[index]);
}

function sameCounts(census: Comparable[], native: Comparable[]): boolean {
  if (census.length !== 1 || native.length !== 1) return true;
  const [ours] = census as [Comparable];
  const theirs = native[0] as Comparable;
  return (
    ours.assertions === null || theirs.assertions === null || ours.assertions === theirs.assertions
  );
}

export function compareNative(
  files: readonly string[],
  census: readonly AnyCensusCase[],
  native: NativeObservation,
): string | null {
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const missing = files.filter((file) => (native.files.get(file) ?? 0) !== 1);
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
    for (const identity of new Set([...left.keys(), ...right.keys()])) {
      const a = left.get(identity) ?? [];
      const b = right.get(identity) ?? [];
      if (!sameStatuses(a, b)) differing++;
      else if (!sameCounts(a, b)) counts++;
    }
    if (differing)
      return `${plural(differing, "test")} in ${file} ran differently under the project's test command than in Sniff's census`;
    if (counts)
      return `${plural(counts, "test")} in ${file} counted different assertions under the project's test command than in Sniff's census`;
  }
  if (native.exit !== 0 && !native.failed)
    return "the project's test command failed outside the test runs Sniff observed";
  return null;
}
