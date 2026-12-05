import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const helper = new URL("../census/vitest-isolated.mjs", import.meta.url).href;
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

function fakeVitest4(viteVersion: string, createVitest: string) {
  const root = mkdtempSync(path.join(tmpdir(), "sniff-fake-vitest-"));
  roots.push(root);
  const write = (name: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  };
  write("package.json", JSON.stringify({ type: "module" }));
  write("node_modules/vite/package.json", JSON.stringify({ name: "vite", version: viteVersion }));
  write(
    "node_modules/vitest/dist/node.js",
    `export const version = "4.1.0";\nexport async function createVitest(mode, options, overrides) {\n${createVitest}\n}\n`,
  );
  const scratch = path.join(root, "scratch");
  mkdirSync(scratch);
  return { runner: path.join(root, "node_modules/vitest/dist/node.js"), scratch };
}

describe("Vitest 4 cache isolation", () => {
  it("refuses Vite versions without configLoader before Vitest starts", async () => {
    const { runner, scratch } = fakeVitest4(
      "6.0.11",
      `globalThis.sniffFakeStarted = true; throw new Error("started");`,
    );
    const { createIsolatedVitest } = await import(helper);
    await expect(createIsolatedVitest(runner, scratch)).rejects.toThrow(
      "Vitest caches could not be isolated",
    );
    expect((globalThis as { sniffFakeStarted?: boolean }).sniffFakeStarted).toBeUndefined();
  });

  it("checks the resolved cache directory before any server starts", async () => {
    const { runner, scratch } = fakeVitest4(
      "7.3.8",
      `const guard = overrides.plugins.at(-1);
       guard.configResolved({ cacheDir: ${JSON.stringify(path.join(tmpdir(), "live-cache"))}, inlineConfig: { configLoader: overrides.configLoader }, test: {}, plugins: [guard] });
       throw new Error("server started");`,
    );
    const { createIsolatedVitest } = await import(helper);
    await expect(createIsolatedVitest(runner, scratch)).rejects.toThrow(
      "Vitest caches could not be isolated",
    );
  });

  it("forces isolated Vitest 4 cache options", async () => {
    const { runner, scratch } = fakeVitest4(
      "8.4.1",
      `globalThis.sniffFakeOptions = { options, overrides };
       throw new Error("captured");`,
    );
    const { createIsolatedVitest } = await import(helper);
    await expect(createIsolatedVitest(runner, scratch)).rejects.toThrow("captured");
    const { options, overrides } = (
      globalThis as {
        sniffFakeOptions?: {
          options: Record<string, unknown>;
          overrides: Record<string, unknown> & { plugins: { name: string; enforce: string }[] };
        };
      }
    ).sniffFakeOptions ?? { options: {}, overrides: { plugins: [] } };
    expect(options).toMatchObject({
      watch: false,
      cache: false,
      experimental: { fsModuleCache: false, fsModuleCachePath: path.join(scratch, "module-cache") },
    });
    expect(overrides).toMatchObject({
      cacheDir: path.join(scratch, "vite-cache"),
      server: { watch: null },
    });
    expect(overrides.plugins.at(-1)).toMatchObject({
      name: "sniff:census-isolation",
      enforce: "post",
    });
  });
});
