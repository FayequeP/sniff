import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const problem = () => {
  throw new Error("Vitest caches could not be isolated");
};

function insideScratch(scratch) {
  return (path) => {
    if (typeof path !== "string" || !isAbsolute(path)) return false;
    const location = relative(scratch, path);
    return location !== ".." && !location.startsWith(`..${sep}`) && !isAbsolute(location);
  };
}

function configFile(viteOptions) {
  const files = ["vitest.config", "vite.config"].flatMap((name) =>
    [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"].map((ext) => `${name}${ext}`),
  );
  return typeof viteOptions.configFile === "string"
    ? resolve(viteOptions.configFile)
    : viteOptions.configFile === false
      ? undefined
      : files.map((file) => resolve(file)).find(existsSync);
}

function configLoader(viteOptions) {
  let loader = viteOptions.configLoader;
  if (loader === undefined) {
    const configured = configFile(viteOptions);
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
  return loader;
}

export async function createIsolatedVitest(runner, scratch, viteOptions = {}) {
  if (!isAbsolute(scratch)) problem();
  const api = await import(pathToFileURL(runner).href);
  if (typeof api.version === "string" && /^4\./.test(api.version))
    return createIsolatedVitest4(api, runner, scratch, viteOptions);
  return createIsolatedVitest5(api, scratch, viteOptions);
}

async function createIsolatedVitest5(api, scratch, viteOptions) {
  const isolated = insideScratch(scratch);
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

  const { createVitest, resolveConfig, PluginHarness } = api;
  if (
    typeof createVitest !== "function" ||
    typeof resolveConfig !== "function" ||
    typeof PluginHarness !== "function"
  ) {
    problem();
  }
  const options = {
    watch: false,
    reporters: [],
    allowOnly: true,
    includeTaskLocation: true,
    bail: 0,
    cache: false,
    fsModuleCache: false,
    fsModuleCachePath: join(scratch, "module-cache"),
  };
  const loader = configLoader(viteOptions);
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

async function createIsolatedVitest4({ createVitest }, runner, scratch, viteOptions) {
  const isolated = insideScratch(scratch);
  if (typeof createVitest !== "function") problem();
  const vite = JSON.parse(
    readFileSync(createRequire(realpathSync(runner)).resolve("vite/package.json"), "utf8"),
  ).version;
  const [major, minor] = String(vite).split(".").map(Number);
  if (!(major > 6 || (major === 6 && minor >= 1))) problem();
  const fsModuleCachePath = join(scratch, "module-cache");
  const assertIsolatedCache = (config, viteConfig) => {
    if (
      config?.cache !== false ||
      config.experimental?.fsModuleCache === true ||
      (config.experimental?.fsModuleCachePath !== undefined &&
        !isolated(config.experimental.fsModuleCachePath)) ||
      config.experimental?.viteModuleRunner === false ||
      !isolated(viteConfig?.cacheDir) ||
      config.browser?.enabled
    ) {
      problem();
    }
  };
  const loader = configLoader(viteOptions);
  const configured = configFile(viteOptions);
  const guard = {
    name: "sniff:census-isolation",
    enforce: "post",
    configResolved(config) {
      const test = config.test ?? {};
      if (
        !isolated(config.cacheDir) ||
        config.inlineConfig?.configLoader !== loader ||
        (config.configFile ? resolve(config.configFile) : undefined) !== configured ||
        test.projects !== undefined ||
        "workspace" in test ||
        test.browser?.enabled ||
        config.plugins.some((plugin) => plugin.configureVitest)
      ) {
        problem();
      }
    },
  };
  const vitest = await createVitest(
    "test",
    {
      watch: false,
      reporters: [],
      allowOnly: true,
      includeTaskLocation: true,
      bail: 0,
      cache: false,
      experimental: { fsModuleCache: false, fsModuleCachePath },
      config: configured ?? false,
    },
    {
      ...viteOptions,
      configLoader: loader,
      server: { ...viteOptions.server, watch: null },
      cacheDir: join(scratch, "vite-cache"),
      plugins: [...(viteOptions.plugins ?? []), guard],
    },
  );
  try {
    if (
      vitest.config.experimental?.fsModuleCachePath !== undefined &&
      resolve(vitest.config.experimental.fsModuleCachePath) !== fsModuleCachePath
    )
      problem();
    assertIsolatedCache(vitest.config, vitest.vite.config);
    if (
      vitest.projects.length !== 1 ||
      vitest.projects[0].vite !== vitest.vite ||
      !vitest.vite.config.plugins.includes(guard)
    )
      problem();
    for (const project of vitest.projects) assertIsolatedCache(project.config, project.vite.config);
    return vitest;
  } catch (error) {
    await vitest.close().catch(() => {});
    throw error;
  }
}
