import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

export async function createIsolatedVitest(runner, scratch, viteOptions = {}, cliOptions = {}) {
  const problem = () => {
    throw new Error("Vitest caches could not be isolated");
  };
  const isolated = (path) => {
    if (typeof path !== "string" || !isAbsolute(path)) return false;
    const location = relative(scratch, path);
    return location !== ".." && !location.startsWith(`..${sep}`) && !isAbsolute(location);
  };
  const assertIsolatedCache = (config, viteConfig) => {
    if (
      config?.fsModuleCache !== false ||
      !isolated(config.fsModuleCachePath) ||
      !isolated(viteConfig?.cacheDir) ||
      (config.cache !== false && !isolated(config.cache?.dir)) ||
      config.browser?.enabled
    ) {
      problem();
    }
  };

  if (!isAbsolute(scratch)) problem();
  const { createVitest, resolveConfig, PluginHarness } = await import(pathToFileURL(runner).href);
  if (
    typeof createVitest !== "function" ||
    typeof resolveConfig !== "function" ||
    typeof PluginHarness !== "function"
  ) {
    problem();
  }
  const options = {
    ...cliOptions,
    watch: false,
    reporters: [],
    allowOnly: true,
    includeTaskLocation: true,
    bail: 0,
    cache: false,
    fsModuleCache: false,
    fsModuleCachePath: join(scratch, "module-cache"),
  };
  let loader = viteOptions.configLoader;
  if (loader === undefined) {
    const files = ["vitest.config", "vite.config"].flatMap((name) =>
      [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"].map((ext) => `${name}${ext}`),
    );
    const root = resolve(cliOptions.root ?? ".");
    const configured =
      typeof viteOptions.configFile === "string"
        ? resolve(viteOptions.configFile)
        : viteOptions.configFile === false
          ? undefined
          : typeof cliOptions.config === "string"
            ? resolve(root, cliOptions.config)
            : files.map((file) => resolve(root, file)).find(existsSync);
    let commonjs = Boolean(configured && /\.(?:cjs|cts)$/.test(configured));
    if (configured?.endsWith(".js")) {
      commonjs = true;
      let current = dirname(configured);
      while (true) {
        const manifest = join(current, "package.json");
        if (existsSync(manifest)) {
          commonjs = JSON.parse(readFileSync(manifest, "utf8")).type !== "module";
          break;
        }
        const parent = dirname(current);
        if (parent === current) break;
        current = parent;
      }
    }
    loader = commonjs ? "native" : "runner";
  }
  if (loader !== "runner" && loader !== "native") problem();
  const overrides = {
    ...viteOptions,
    configLoader: loader,
    server: { ...viteOptions.server, watch: null },
    cacheDir: join(scratch, "vite-cache"),
  };
  const bootstrapRoot = join(scratch, "bootstrap");
  mkdirSync(bootstrapRoot, { recursive: true });
  const bootstrap = await createVitest(
    "test",
    { ...options, root: bootstrapRoot },
    { ...overrides, configFile: false },
  );
  const Vitest = bootstrap.constructor;
  const canStart = typeof Vitest === "function" && typeof bootstrap._start === "function";
  await bootstrap.close();
  if (!canStart) problem();
  const harness = new PluginHarness();
  const resolved = await resolveConfig(options, overrides, harness);
  if (
    resolved.test?.cache !== false ||
    !Array.isArray(resolved.test.resolvedProjects) ||
    !resolved.test.resolvedProjects.length
  ) {
    problem();
  }
  assertIsolatedCache(resolved.test, resolved);
  for (const project of resolved.test.resolvedProjects)
    assertIsolatedCache(project.projectConfig, project.viteConfig);
  const vitest = new Vitest(harness, resolved);
  try {
    await vitest._start(resolved);
    for (const project of vitest.projects) assertIsolatedCache(project.config, project.vite.config);
    return vitest;
  } catch (error) {
    await vitest.close().catch(() => {});
    throw error;
  }
}
