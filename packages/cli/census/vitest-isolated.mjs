import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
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

function localConfig(root, config) {
  const specifier = posix.normalize(config.replaceAll("\\", "/"));
  if (isAbsolute(config) || specifier === ".." || specifier.startsWith("../"))
    return resolve(root, config);
  const lookup = spawnSync(
    process.execPath,
    ["--experimental-import-meta-resolve", "--input-type=module", "-e", packageLookup],
    {
      encoding: "utf8",
      env: { ...process.env, NODE_OPTIONS: "" },
      input: JSON.stringify([
        specifier,
        pathToFileURL(root).href,
        pathToFileURL(join(root, "_index.js")).href,
      ]),
    },
  );
  if (lookup.error || lookup.status !== 0) problem();
  if (lookup.stdout) throw new Error("Vitest package config specifiers are not supported");
  return resolve(root, config);
}

const packageLookup = `import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const [specifier, ...parents] = JSON.parse(readFileSync(0, "utf8"));
const candidates = [specifier, ...[".mjs", ".cjs", ".js", ".json"].flatMap((ext) => [specifier + ext, specifier + "/index" + ext])];
for (const parent of parents)
  for (const candidate of candidates) {
    try {
      const url = import.meta.resolve(candidate, parent);
      if (url.startsWith("file:") && existsSync(fileURLToPath(url))) {
        process.stdout.write(url);
        process.exit(0);
      }
    } catch {}
  }`;

function configFile(viteOptions, cliOptions) {
  const files = ["vitest.config", "vite.config"].flatMap((name) =>
    [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"].map((ext) => `${name}${ext}`),
  );
  const root = resolve(cliOptions.root ?? ".");
  return typeof viteOptions.configFile === "string"
    ? resolve(viteOptions.configFile)
    : viteOptions.configFile === false
      ? undefined
      : typeof cliOptions.config === "string"
        ? localConfig(root, cliOptions.config)
        : files.map((file) => resolve(root, file)).find(existsSync);
}

function configLoader(viteOptions, cliOptions) {
  let loader = viteOptions.configLoader;
  if (loader === undefined) {
    const configured = configFile(viteOptions, cliOptions);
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

export async function createIsolatedVitest(runner, scratch, viteOptions = {}, cliOptions = {}) {
  if (!isAbsolute(scratch)) problem();
  const api = await import(pathToFileURL(runner).href);
  if (typeof api.version === "string" && /^4\./.test(api.version))
    return createIsolatedVitest4(api, runner, scratch, viteOptions, cliOptions);
  return createIsolatedVitest5(api, scratch, viteOptions, cliOptions);
}

async function createIsolatedVitest5(api, scratch, viteOptions, cliOptions) {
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
    ...cliOptions,
    ...(typeof cliOptions.config === "string" && { config: configFile(viteOptions, cliOptions) }),
    watch: false,
    reporters: [],
    allowOnly: true,
    includeTaskLocation: true,
    bail: 0,
    cache: false,
    fsModuleCache: false,
    fsModuleCachePath: join(scratch, "module-cache"),
  };
  const loader = configLoader(viteOptions, cliOptions);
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

async function createIsolatedVitest4(
  { createVitest, VitestPlugin, createViteServer },
  runner,
  scratch,
  viteOptions,
  cliOptions,
) {
  const isolated = insideScratch(scratch);
  if (
    typeof createVitest !== "function" ||
    typeof VitestPlugin !== "function" ||
    typeof createViteServer !== "function"
  )
    problem();
  const vitePackage = createRequire(realpathSync(runner)).resolve("vite/package.json");
  const [major, minor] = String(JSON.parse(readFileSync(vitePackage, "utf8")).version)
    .split(".")
    .map(Number);
  if (!(major > 6 || (major === 6 && minor >= 4))) problem();
  const { mergeConfig, resolveConfig } = await import(
    pathToFileURL(join(dirname(realpathSync(vitePackage)), "dist/node/index.js")).href
  );
  if (typeof mergeConfig !== "function" || typeof resolveConfig !== "function") problem();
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
  const loader = configLoader(viteOptions, cliOptions);
  const configured = configFile(viteOptions, cliOptions);
  const options = {
    ...cliOptions,
    watch: false,
    reporters: [],
    allowOnly: true,
    includeTaskLocation: true,
    bail: 0,
    cache: false,
    experimental: { fsModuleCache: false, fsModuleCachePath },
  };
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
    { ...options, root: bootstrapRoot, config: false },
    { ...overrides, configFile: false },
  );
  const Vitest = bootstrap.constructor;
  await bootstrap.close();
  if (typeof Vitest !== "function") problem();
  const vitest = new Vitest("test", structuredClone(options));
  try {
    const resolved = await resolveConfig(
      mergeConfig(
        {
          configFile: configured ?? false,
          configLoader: loader,
          mode: "test",
          plugins: await VitestPlugin({ ...options, config: configured ?? false }, vitest),
        },
        mergeConfig(overrides, { root: options.root }),
      ),
      "serve",
    );
    const effective = resolved._vitest;
    if (
      !effective ||
      !isolated(resolved.cacheDir) ||
      (resolved.configFile ? resolve(resolved.configFile) : undefined) !== configured ||
      effective.projects !== undefined ||
      "workspace" in effective ||
      resolved.plugins.some((plugin) => plugin.configureVitest)
    )
      problem();
    assertIsolatedCache(effective, resolved);
    const server = await createViteServer(resolved);
    if (server.config !== resolved || vitest.vite?.config !== resolved) problem();
    if (vitest.config.api?.port) await server.listen();
    if (
      vitest.config.experimental?.fsModuleCachePath !== undefined &&
      resolve(vitest.config.experimental.fsModuleCachePath) !== fsModuleCachePath
    )
      problem();
    assertIsolatedCache(vitest.config, vitest.vite.config);
    if (vitest.projects.length !== 1 || vitest.projects[0].vite !== vitest.vite) problem();
    for (const project of vitest.projects) assertIsolatedCache(project.config, project.vite.config);
    return vitest;
  } catch (error) {
    await vitest.close().catch(() => {});
    throw error;
  }
}
