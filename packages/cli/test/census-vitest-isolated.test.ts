import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const helper = new URL("../census/vitest-isolated.mjs", import.meta.url).href;
const roots: string[] = [];
type Fake = { started?: boolean; options?: Record<string, unknown>; inline?: unknown };
const fake = () => (globalThis as { sniffFake?: Fake }).sniffFake ?? {};

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
  delete (globalThis as { sniffFake?: Fake }).sniffFake;
});

function fakeVitest4(viteVersion: string, resolved: string) {
  const root = mkdtempSync(path.join(tmpdir(), "sniff-fake-vitest-"));
  roots.push(root);
  const write = (name: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  };
  write("package.json", JSON.stringify({ type: "module" }));
  write("node_modules/vite/package.json", JSON.stringify({ version: viteVersion, type: "module" }));
  write(
    "node_modules/vite/dist/node/index.js",
    `export const mergeConfig = (a, b) => ({ ...a, ...b });
     export async function resolveConfig(inline) { globalThis.sniffFake.inline = inline; return ${resolved}; }`,
  );
  write(
    "node_modules/vitest/dist/node.js",
    `globalThis.sniffFake = {};
     class Vitest { async close() {} }
     export const version = "4.1.0";
     export async function createVitest() { return new Vitest(); }
     export async function VitestPlugin(options) { globalThis.sniffFake.options = options; return []; }
     export async function createViteServer() { globalThis.sniffFake.started = true; throw new Error("started"); }`,
  );
  const scratch = path.join(root, "scratch");
  mkdirSync(scratch);
  return { runner: path.join(root, "node_modules/vitest/dist/node.js"), scratch };
}

describe("Vitest 4 cache isolation", () => {
  it("refuses Vite versions that cannot start from a validated configuration", async () => {
    const { runner, scratch } = fakeVitest4("6.3.5", "{}");
    const { createIsolatedVitest } = await import(helper);
    await expect(createIsolatedVitest(runner, scratch)).rejects.toThrow(
      "Vitest caches could not be isolated",
    );
    expect(fake().options).toBeUndefined();
    expect(fake().started).toBeUndefined();
  });

  it("checks the settled configuration before any server starts", async () => {
    const { runner, scratch } = fakeVitest4(
      "7.3.8",
      `{ cacheDir: ${JSON.stringify(path.join(tmpdir(), "live-cache"))}, plugins: [], test: {} }`,
    );
    const { createIsolatedVitest } = await import(helper);
    await expect(createIsolatedVitest(runner, scratch)).rejects.toThrow(
      "Vitest caches could not be isolated",
    );
    expect(fake().started).toBeUndefined();
  });

  it("starts only from the configuration it validated, with isolated options", async () => {
    const { runner, scratch } = fakeVitest4(
      "8.4.1",
      `{ cacheDir: inline.cacheDir + "/vitest", configFile: inline.configFile || undefined, plugins: [], test: {}, _vitest: globalThis.sniffFake.options }`,
    );
    const { createIsolatedVitest } = await import(helper);
    await expect(createIsolatedVitest(runner, scratch)).rejects.toThrow("started");
    expect(fake().options).toMatchObject({
      watch: false,
      cache: false,
      experimental: { fsModuleCache: false, fsModuleCachePath: path.join(scratch, "module-cache") },
    });
    expect(fake().inline).toMatchObject({
      cacheDir: path.join(scratch, "vite-cache"),
      server: { watch: null },
    });
  });
});
