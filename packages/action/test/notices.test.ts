import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Metafile } from "esbuild";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const script = fileURLToPath(new URL("../scripts/notices.mjs", import.meta.url));
const { thirdPartyNotices } = (await import(script)) as {
  thirdPartyNotices: (metafiles: Pick<Metafile, "inputs">[], cwd?: string) => string;
};

it("includes every bundled package and its complete license and notice files", async () => {
  const cli = join(root, "packages/cli");
  const common = {
    bundle: true,
    platform: "node" as const,
    target: "node24",
    format: "esm" as const,
    metafile: true as const,
    write: false as const,
    logLevel: "silent" as const,
  };
  const [wrapper, shared] = await Promise.all([
    build({
      ...common,
      entryPoints: [join(root, "packages/action/src/main.ts")],
      outfile: join(root, "dist/index.js"),
      external: ["./action.js"],
    }),
    build({
      ...common,
      entryPoints: {
        action: join(root, "packages/action/src/action.ts"),
        "cli/dist/main": join(cli, "src/main.ts"),
        "cli/dist/budget": join(cli, "src/budget.ts"),
        "cli/dist/diff": join(cli, "src/diff.ts"),
        "cli/dist/weakening/js": join(cli, "src/weakening/js.ts"),
        "dist/weakening/js": join(cli, "src/weakening/js.ts"),
        "dist/census/js-attribution": join(cli, "src/census/js-attribution.ts"),
        "census/vitest-driver": join(cli, "census/vitest-driver.mjs"),
      },
      outdir: join(root, "dist"),
      splitting: true,
      chunkNames: "cli/dist/chunk-[hash]",
    }),
  ]);
  const metadata = [wrapper.metafile, shared.metafile];
  const notices = readFileSync(join(root, "dist/THIRD_PARTY_NOTICES"), "utf8");
  expect(notices).toBe(thirdPartyNotices(metadata));

  const packages = new Map<string, Set<string>>();
  for (const input of metadata.flatMap((file) => Object.keys(file.inputs))) {
    let directory = dirname(realpathSync(resolve(input)));
    if (!directory.split(sep).includes("node_modules")) continue;
    const ancestors = new Set<string>();
    while (true) {
      ancestors.add(directory);
      const manifestPath = join(directory, "package.json");
      if (existsSync(manifestPath)) {
        const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
          name?: string;
          version?: string;
        };
        if (manifest.name && manifest.version) break;
      }
      const parent = dirname(directory);
      if (parent === directory) throw new Error(`Package root not found for ${input}`);
      directory = parent;
    }
    const previous = packages.get(directory) ?? new Set<string>();
    for (const ancestor of ancestors) previous.add(ancestor);
    packages.set(directory, previous);
  }
  expect(packages.size).toBeGreaterThan(3);
  for (const [directory, ancestors] of packages) {
    const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as {
      name: string;
      version: string;
      license: string;
    };
    const id = `${manifest.name}@${manifest.version} (${manifest.license})`;
    expect(notices.includes(id), `Missing bundled package ${id}`).toBe(true);
    for (const ancestor of ancestors) {
      for (const file of readdirSync(ancestor).filter((name) =>
        /^(?:licen[cs]e|copying|notice|copyright)(?:[._-]|$)/i.test(name),
      )) {
        const path = join(ancestor, file);
        const text = readFileSync(path, "utf8").trimEnd();
        const label = relative(directory, path).split(sep).join("/");
        expect(notices.includes(`--- ${label} ---\n${text}`), `Missing ${label} for ${id}`).toBe(
          true,
        );
      }
    }
  }
  expect(notices).toContain("@babel/parser@");
  expect(notices).toContain("@babel/traverse@");
  expect(notices).toContain("zod@");
  expect(notices).toContain("Copyright (c) 2020 Ethan Arrowood");
});

it("sorts and deduplicates packages while retaining license and notice texts", () => {
  const dir = mkdtempSync(join(tmpdir(), "sniff-notices-"));
  try {
    const pkg = join(dir, "node_modules/@example/library");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(
      join(pkg, "package.json"),
      JSON.stringify({ name: "@example/library", version: "1.2.3", license: "MIT" }),
    );
    writeFileSync(join(pkg, "index.js"), "export {};");
    writeFileSync(join(pkg, "LICENSE-MIT.txt"), "Example license text\n");
    writeFileSync(join(pkg, "NOTICE"), "Example notice text\n");
    const nested = join(pkg, "lib/fetch");
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(nested, "index.js"), "export {};");
    writeFileSync(join(nested, "LICENSE"), "Nested license text\n");
    const one = {
      inputs: {
        [join(pkg, "index.js")]: { bytes: 1, imports: [] },
        [join(nested, "index.js")]: { bytes: 1, imports: [] },
      },
    };
    const empty = { inputs: {} };
    const notices = thirdPartyNotices([one, empty, one], dir);
    expect(notices).toBe(thirdPartyNotices([empty, one], dir));
    expect(notices.match(/@example\/library@1\.2\.3 \(MIT\)/g)).toHaveLength(1);
    expect(notices).toContain("Example license text");
    expect(notices).toContain("Example notice text");
    expect(notices).toContain("--- lib/fetch/LICENSE ---\nNested license text");
    writeFileSync(join(pkg, "NOTICE"), "Updated notice text\n");
    expect(thirdPartyNotices([one], dir)).not.toBe(notices);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("fails closed on missing license files and unreviewed license types", () => {
  const dir = mkdtempSync(join(tmpdir(), "sniff-notices-"));
  try {
    const pkg = join(dir, "node_modules/example");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(
      join(pkg, "package.json"),
      JSON.stringify({ name: "example", version: "1.0.0", license: "MIT" }),
    );
    writeFileSync(join(pkg, "index.js"), "export {};");
    writeFileSync(join(pkg, "NOTICE"), "A notice is not a license");
    const metadata = [{ inputs: { [join(pkg, "index.js")]: { bytes: 1, imports: [] } } }];
    expect(() => thirdPartyNotices(metadata, dir)).toThrow(
      "No license file found for example@1.0.0",
    );
    writeFileSync(join(pkg, "LICENSE"), "Unreviewed license text");
    writeFileSync(
      join(pkg, "package.json"),
      JSON.stringify({ name: "example", version: "1.0.0", license: "GPL-3.0" }),
    );
    expect(() => thirdPartyNotices(metadata, dir)).toThrow("Unreviewed license for example@1.0.0");
    writeFileSync(
      join(pkg, "package.json"),
      JSON.stringify({ name: "example", version: "1.0.0", license: "MIT" }),
    );
    writeFileSync(join(pkg, "LICENSE"), "\n");
    expect(() => thirdPartyNotices(metadata, dir)).toThrow("Empty notice file for example@1.0.0");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
