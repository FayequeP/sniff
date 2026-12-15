import { createHash } from "node:crypto";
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
type Inventory = {
  version: number;
  inputs: Record<string, string>;
  sourceMaps: Record<string, string>;
  embedded: Record<string, string[]>;
  components: Record<string, { license: string; file: string; source: string; sha256: string }>;
};
const { thirdPartyNotices } = (await import(script)) as {
  thirdPartyNotices: (
    metafiles: Pick<Metafile, "inputs">[],
    options?: { cwd: string; projectRoot: string; inventory: Inventory; licenseDirectory: string },
  ) => string;
};
const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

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
      external: ["./action.js", "./comment.js", "./gate.js"],
    }),
    build({
      ...common,
      entryPoints: {
        action: join(root, "packages/action/src/action.ts"),
        comment: join(root, "packages/action/src/comment.ts"),
        gate: join(root, "packages/action/src/gate.ts"),
        "cli/dist/main": join(cli, "src/main.ts"),
        "cli/dist/budget": join(cli, "src/budget.ts"),
        "cli/dist/diff": join(cli, "src/diff.ts"),
        "cli/dist/weakening/js": join(cli, "src/weakening/js.ts"),
        "dist/weakening/js": join(cli, "src/weakening/js.ts"),
        "dist/census/js-attribution": join(cli, "src/census/js-attribution.ts"),
        "dist/languages/worker": join(cli, "src/languages/worker.ts"),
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
    const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as {
      name: string;
      version: string;
    };
    const inputId = `${manifest.name}@${manifest.version}/${relative(
      directory,
      realpathSync(resolve(input)),
    )
      .split(sep)
      .join("/")}`;
    expect(notices.includes(`Input: ${inputId}\n`), `Missing input ${inputId}`).toBe(true);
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
  for (const component of [
    "llhttp@8.1.0",
    "ajv@8.18.0",
    "ajv-formats@3.0.1",
    "fast-deep-equal@3.1.3",
    "json-schema-traverse@1.0.0",
    "fast-uri@3.1.8",
    "content-type@1.0.5",
    "fetch-blob@3.1.3",
    "formdata-polyfill@vendored",
    "ws@vendored",
    "globals@16.1.0",
    "unicode-data@16.0.0+18.0.0",
    "shelljs@0.8.3",
    "nodejs-core@vendored",
    "nodejs-libuv@4.x",
    "@modelcontextprotocol/core-internal@2.0.5",
    "@babel/helper-string-parser@8.1.3",
    "@babel/helper-validator-identifier@8.0.6",
  ]) {
    expect(notices.includes(component), `Missing embedded component ${component}`).toBe(true);
  }
  expect(notices).toContain("Copyright Fedor Indutny, 2018.");
  expect(notices).toContain("Copyright (c) 2021-present The Fastify team");
  expect(notices).toContain("Copyright Joyent, Inc. and other Node contributors.");
  expect(notices).toContain("//      Permission is hereby granted, free of charge");
  expect(notices).toContain("// Adapted from https://stackoverflow.com/a/3143231");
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
    mkdirSync(join(dir, "packages/action"), { recursive: true });
    mkdirSync(join(dir, "packages/cli"), { recursive: true });
    const inventory: Inventory = {
      version: 1,
      inputs: {
        "@example/library@1.2.3/index.js": sha256(join(pkg, "index.js")),
        "@example/library@1.2.3/lib/fetch/index.js": sha256(join(nested, "index.js")),
      },
      sourceMaps: {},
      embedded: {},
      components: {},
    };
    const options = { cwd: dir, projectRoot: dir, inventory, licenseDirectory: dir };
    const notices = thirdPartyNotices([one, empty, one], options);
    expect(notices).toBe(thirdPartyNotices([empty, one], options));
    expect(notices.match(/@example\/library@1\.2\.3 \(MIT\)/g)).toHaveLength(1);
    expect(notices).toContain("Example license text");
    expect(notices).toContain("Example notice text");
    expect(notices).toContain("--- lib/fetch/LICENSE ---\nNested license text");
    writeFileSync(join(pkg, "NOTICE"), "Updated notice text\n");
    expect(thirdPartyNotices([one], options)).not.toBe(notices);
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
    mkdirSync(join(dir, "packages/action"), { recursive: true });
    mkdirSync(join(dir, "packages/cli"), { recursive: true });
    const inventory: Inventory = {
      version: 1,
      inputs: { "example@1.0.0/index.js": sha256(join(pkg, "index.js")) },
      sourceMaps: {},
      embedded: {},
      components: {},
    };
    const options = { cwd: dir, projectRoot: dir, inventory, licenseDirectory: dir };
    expect(() => thirdPartyNotices(metadata, options)).toThrow(
      "No license file found for example@1.0.0",
    );
    writeFileSync(join(pkg, "LICENSE"), "Unreviewed license text");
    writeFileSync(
      join(pkg, "package.json"),
      JSON.stringify({ name: "example", version: "1.0.0", license: "GPL-3.0" }),
    );
    expect(() => thirdPartyNotices(metadata, options)).toThrow(
      "Unreviewed license for example@1.0.0",
    );
    writeFileSync(
      join(pkg, "package.json"),
      JSON.stringify({ name: "example", version: "1.0.0", license: "MIT" }),
    );
    writeFileSync(join(pkg, "LICENSE"), "\n");
    expect(() => thirdPartyNotices(metadata, options)).toThrow(
      "Empty notice file for example@1.0.0",
    );
    writeFileSync(join(pkg, "LICENSE"), "Example license text\n");
    delete inventory.inputs["example@1.0.0/index.js"];
    expect(() => thirdPartyNotices(metadata, options)).toThrow("Unreviewed bundled input");
    inventory.inputs["example@1.0.0/index.js"] = sha256(join(pkg, "index.js"));
    writeFileSync(join(pkg, "index.js"), "export const changed = true;");
    expect(() => thirdPartyNotices(metadata, options)).toThrow("Bundled input changed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("rejects unreviewed source-map components and changed embedded licenses", () => {
  const dir = mkdtempSync(join(tmpdir(), "sniff-embedded-notices-"));
  try {
    const pkg = join(dir, "node_modules/example");
    mkdirSync(pkg, { recursive: true });
    mkdirSync(join(dir, "packages/action"), { recursive: true });
    mkdirSync(join(dir, "packages/cli"), { recursive: true });
    writeFileSync(
      join(pkg, "package.json"),
      JSON.stringify({ name: "example", version: "1.0.0", license: "MIT" }),
    );
    writeFileSync(join(pkg, "LICENSE"), "Package license\n");
    writeFileSync(
      join(pkg, "index.js"),
      "// Copyright Example\n// Permission is hereby granted\nexport {};",
    );
    writeFileSync(
      join(pkg, "index.js.map"),
      JSON.stringify({
        sources: ["../../node_modules/.pnpm/other@1.2.3/node_modules/other/index.js"],
      }),
    );
    const key = "example@1.0.0/index.js";
    const metadata = [{ inputs: { [join(pkg, "index.js")]: { bytes: 1, imports: [] } } }];
    const inventory: Inventory = {
      version: 1,
      inputs: { [key]: sha256(join(pkg, "index.js")) },
      sourceMaps: { [key]: sha256(join(pkg, "index.js.map")) },
      embedded: {},
      components: {},
    };
    const options = { cwd: dir, projectRoot: dir, inventory, licenseDirectory: dir };
    expect(() => thirdPartyNotices(metadata, options)).toThrow("Unreviewed embedded component");
    inventory.embedded[key] = ["other@1.2.3"];
    expect(() => thirdPartyNotices(metadata, options)).toThrow("Missing embedded notice");
    writeFileSync(join(dir, "other-license.txt"), "Embedded license\n");
    inventory.components["other@1.2.3"] = {
      license: "BSD-3-Clause",
      file: "other-license.txt",
      source: "https://example.com/other/LICENSE",
      sha256: sha256(join(dir, "other-license.txt")),
    };
    const notices = thirdPartyNotices(metadata, options);
    expect(notices).toContain("// Copyright Example\n// Permission is hereby granted");
    expect(notices).toContain("other@1.2.3 (BSD-3-Clause)");
    expect(notices).toContain("Embedded license");
    writeFileSync(join(dir, "other-license.txt"), "Changed license\n");
    expect(() => thirdPartyNotices(metadata, options)).toThrow("Embedded license changed");
    writeFileSync(join(pkg, "index.js.map"), "{}");
    expect(() => thirdPartyNotices(metadata, options)).toThrow("Source map changed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("assigns a nested vendored input to its nearest named package and license", () => {
  const dir = mkdtempSync(join(tmpdir(), "sniff-vendored-notices-"));
  try {
    const outer = join(dir, "node_modules/outer");
    const inner = join(outer, "vendor/inner");
    mkdirSync(inner, { recursive: true });
    mkdirSync(join(dir, "packages/action"), { recursive: true });
    mkdirSync(join(dir, "packages/cli"), { recursive: true });
    writeFileSync(
      join(outer, "package.json"),
      JSON.stringify({ name: "outer", version: "1.0.0", license: "MIT" }),
    );
    writeFileSync(join(outer, "LICENSE"), "Outer license\n");
    writeFileSync(
      join(inner, "package.json"),
      JSON.stringify({ name: "inner", version: "2.0.0", license: "BSD-3-Clause" }),
    );
    writeFileSync(join(inner, "LICENSE"), "Inner license\n");
    writeFileSync(join(inner, "index.js"), "export {};");
    const key = "inner@2.0.0/index.js";
    const inventory: Inventory = {
      version: 1,
      inputs: { [key]: sha256(join(inner, "index.js")) },
      sourceMaps: {},
      embedded: {},
      components: {},
    };
    const notices = thirdPartyNotices(
      [{ inputs: { [join(inner, "index.js")]: { bytes: 1, imports: [] } } }],
      { cwd: dir, projectRoot: dir, inventory, licenseDirectory: dir },
    );
    expect(notices).toContain("inner@2.0.0 (BSD-3-Clause)");
    expect(notices).toContain(`Input: ${key}`);
    expect(notices).toContain("Inner license");
    expect(notices).not.toContain("Outer license");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
