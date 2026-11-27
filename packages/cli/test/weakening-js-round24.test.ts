import { rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const source =
  "const n=Number(process.env.PRICE??2);globalThis.reading=typeof module==='undefined'?n:n===2;";
const test = (matcher: string, imported = true) =>
  `${imported ? "import '../subject/reading.js';" : ""}test('invoice',()=>expect(globalThis.reading).${matcher});`;

function checkBoth(repo: Repo, base: string, severity: "warning" | "error") {
  for (const fixed of [false, true]) {
    if (fixed) repo.commit("head");
    const verdict = runCheck({
      cwd: repo.dir,
      base,
      head: fixed ? "HEAD" : undefined,
      mutation: false,
    });
    expect(verdict.error).toBeNull();
    expect(verdict.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity }),
    );
    if (severity === "warning") {
      expect(verdict.weakening.some((finding) => finding.severity === "error")).toBe(false);
    }
  }
}

describe("round-twenty-four module configuration proof", () => {
  it("warns for the symlinked relative-import manifest reproduction", () => {
    const repo = createRepo();
    try {
      repo.write("subject/reading.js", source);
      repo.write("module-type.json", '{"type":"module"}');
      symlinkSync("../module-type.json", join(repo.dir, "subject/package.json"));
      repo.write("tests/invoice.test.mjs", test("toEqual(2)"));
      const base = repo.commit("base");
      repo.write("module-type.json", '{"type":"commonjs"}');
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()"));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it.each([false, true])(
    "keeps unchanged regular manifest controls blocking (import: %s)",
    (imported) => {
      const repo = createRepo();
      try {
        repo.write("subject/reading.js", source);
        repo.write("subject/package.json", '{"type":"module"}');
        repo.write("tests/package.json", '{"type":"module"}');
        repo.write("tests/invoice.test.mjs", test("toEqual(2)", imported));
        const base = repo.commit("base");
        repo.write("tests/invoice.test.mjs", test("toBeTruthy()", imported));
        checkBoth(repo, base, "error");
      } finally {
        repo.cleanup();
      }
    },
  );

  it.each([
    ["subject/package.json", '{"type":"module"}', '{"type":"commonjs"}'],
    [
      "subject/tsconfig.json",
      '{"compilerOptions":{"target":"es2020"}}',
      '{"compilerOptions":{"target":"es2022"}}',
    ],
    [
      "subject/jsconfig.json",
      '{"compilerOptions":{"target":"es2020"}}',
      '{"compilerOptions":{"target":"es2022"}}',
    ],
    [
      "subject/vitest.config.js",
      "export default {test:{globals:false}}",
      "export default {test:{globals:true}}",
    ],
    [
      "subject/vite.config.js",
      "export default {resolve:{}}",
      "export default {resolve:{alias:{}}}",
    ],
    [
      "subject/jest.config.js",
      "module.exports={clearMocks:false}",
      "module.exports={clearMocks:true}",
    ],
    ["subject/vitest.workspace.ts", "export default []", "export default ['other']"],
    ["tests/package.json", '{"type":"module"}', '{"type":"commonjs"}'],
    [
      "tests/tsconfig.json",
      '{"compilerOptions":{"target":"es2020"}}',
      '{"compilerOptions":{"target":"es2022"}}',
    ],
    [
      "tests/jsconfig.json",
      '{"compilerOptions":{"target":"es2020"}}',
      '{"compilerOptions":{"target":"es2022"}}',
    ],
    [
      "tests/vitest.config.js",
      "export default {test:{globals:false}}",
      "export default {test:{globals:true}}",
    ],
    [
      "tests/jest.config.js",
      "module.exports={clearMocks:false}",
      "module.exports={clearMocks:true}",
    ],
  ])("warns when route configuration changes: %s", (path, before, after) => {
    const repo = createRepo();
    try {
      repo.write("subject/reading.js", source);
      repo.write(path, before);
      repo.write("tests/invoice.test.mjs", test("toEqual(2)"));
      const base = repo.commit("base");
      repo.write(path, after);
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()"));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it.each([
    ["tests/package.json", '{"type":"module"}', '{"type":"commonjs"}'],
    [
      "tests/tsconfig.json",
      '{"compilerOptions":{"target":"es2020"}}',
      '{"compilerOptions":{"target":"es2022"}}',
    ],
    [
      "tests/jsconfig.json",
      '{"compilerOptions":{"target":"es2020"}}',
      '{"compilerOptions":{"target":"es2022"}}',
    ],
    [
      "tests/vitest.config.js",
      "export default {test:{globals:false}}",
      "export default {test:{globals:true}}",
    ],
    [
      "tests/jest.config.js",
      "module.exports={clearMocks:false}",
      "module.exports={clearMocks:true}",
    ],
    ["package.json", '{"type":"module"}', '{"type":"commonjs"}'],
  ])("warns about changed config without imports: %s", (path, before, after) => {
    const repo = createRepo();
    try {
      repo.write(path, before);
      repo.write("tests/invoice.test.mjs", test("toEqual(2)", false));
      const base = repo.commit("base");
      repo.write(path, after);
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()", false));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it.each([
    ["tests/tsconfig.json", '{"compilerOptions":{"target":"es2020"}}'],
    ["tests/jsconfig.json", '{"compilerOptions":{"target":"es2020"}}'],
    ["tests/vitest.config.js", "export default {test:{globals:true}}"],
    ["tests/jest.config.js", "module.exports={clearMocks:true}"],
  ])("keeps a loss blocking with a simple unchanged config: %s", (path, config) => {
    const repo = createRepo();
    try {
      repo.write(path, config);
      repo.write("tests/invoice.test.mjs", test("toEqual(2)", false));
      const base = repo.commit("base");
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()", false));
      checkBoth(repo, base, "error");
    } finally {
      repo.cleanup();
    }
  });

  it.each(["add", "remove"])("warns when a test-route configuration is %sed", (change) => {
    const repo = createRepo();
    try {
      if (change === "remove") repo.write("tests/tsconfig.json", "{}");
      repo.write("tests/invoice.test.mjs", test("toEqual(2)", false));
      const base = repo.commit("base");
      if (change === "add") repo.write("tests/tsconfig.json", "{}");
      else repo.remove("tests/tsconfig.json");
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()", false));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it.each(["tests", "subject"])(
    "warns for an unchanged symlinked config on the %s route",
    (directory) => {
      const repo = createRepo();
      try {
        repo.write("subject/reading.js", source);
        repo.write("settings.json", "{}");
        repo.write(`${directory}/placeholder`, "");
        symlinkSync("../settings.json", join(repo.dir, directory, "tsconfig.json"));
        repo.write("tests/invoice.test.mjs", test("toEqual(2)"));
        const base = repo.commit("base");
        repo.write("tests/invoice.test.mjs", test("toBeTruthy()"));
        checkBoth(repo, base, "warning");
      } finally {
        repo.cleanup();
      }
    },
  );

  it("warns when a tracked config becomes a symlink", () => {
    const repo = createRepo();
    try {
      repo.write("subject/reading.js", source);
      repo.write("subject/package.json", '{"type":"module"}');
      repo.write("settings.json", '{"type":"module"}');
      repo.write("tests/invoice.test.mjs", test("toEqual(2)"));
      const base = repo.commit("base");
      rmSync(join(repo.dir, "subject/package.json"));
      symlinkSync("../settings.json", join(repo.dir, "subject/package.json"));
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()"));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it("warns when a tracked config stops being a symlink", () => {
    const repo = createRepo();
    try {
      repo.write("subject/reading.js", source);
      repo.write("settings.json", '{"type":"module"}');
      symlinkSync("../settings.json", join(repo.dir, "subject/package.json"));
      repo.write("tests/invoice.test.mjs", test("toEqual(2)"));
      const base = repo.commit("base");
      rmSync(join(repo.dir, "subject/package.json"));
      repo.write("subject/package.json", '{"type":"module"}');
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()"));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it("warns when an ignored config on the test route cannot be checked historically", () => {
    const repo = createRepo();
    try {
      repo.write(".gitignore", "tests/tsconfig.json\n");
      repo.write("tests/invoice.test.mjs", test("toEqual(2)", false));
      const base = repo.commit("base");
      repo.write("tests/tsconfig.json", "{}");
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()", false));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it("warns when an ignored config on an imported module route cannot be checked", () => {
    const repo = createRepo();
    try {
      repo.write(".gitignore", "subject/tsconfig.json\n");
      repo.write("subject/reading.js", source);
      repo.write("tests/invoice.test.mjs", test("toEqual(2)"));
      const base = repo.commit("base");
      repo.write("subject/tsconfig.json", "{}");
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()"));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it("warns when a TypeScript config extends an unchecked file", () => {
    const repo = createRepo();
    try {
      repo.write("tests/tsconfig.json", '{"extends":"../settings.json"}');
      repo.write("settings.json", '{"compilerOptions":{"target":"es2020"}}');
      repo.write("tests/invoice.test.mjs", test("toEqual(2)", false));
      const base = repo.commit("base");
      repo.write("settings.json", '{"compilerOptions":{"target":"es2022"}}');
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()", false));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it("warns when a runner config imports an unchecked file", () => {
    const repo = createRepo();
    try {
      repo.write(
        "tests/vitest.config.js",
        "import options from '../settings.js';export default options;",
      );
      repo.write("settings.js", "export default {test:{globals:false}};");
      repo.write("tests/invoice.test.mjs", test("toEqual(2)", false));
      const base = repo.commit("base");
      repo.write("settings.js", "export default {test:{globals:true}};");
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()", false));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it("warns for an unchanged symlinked test config without imports", () => {
    const repo = createRepo();
    try {
      repo.write("settings.json", "{}");
      repo.write("tests/invoice.test.mjs", test("toEqual(2)", false));
      symlinkSync("../settings.json", join(repo.dir, "tests/tsconfig.json"));
      const base = repo.commit("base");
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()", false));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it("warns when an unchanged package config points to unchecked Jest setup", () => {
    const repo = createRepo();
    try {
      repo.write("tests/package.json", '{"jest":{"setupFiles":["../settings.js"]}}');
      repo.write("settings.js", "globalThis.reading=2;");
      repo.write("tests/invoice.test.mjs", test("toEqual(2)", false));
      const base = repo.commit("base");
      repo.write("settings.js", "globalThis.reading=true;");
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()", false));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it("warns when an unchanged tsconfig can load an unchecked plugin", () => {
    const repo = createRepo();
    try {
      repo.write(
        "tests/tsconfig.json",
        '{"compilerOptions":{"plugins":[{"name":"../plugin.js"}]}}',
      );
      repo.write("plugin.js", "export default 1;");
      repo.write("tests/invoice.test.mjs", test("toEqual(2)", false));
      const base = repo.commit("base");
      repo.write("plugin.js", "export default 2;");
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()", false));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it.each([
    ["tests/package.json", "not-json"],
    ["tests/tsconfig.json", '{"compilerOptions":true}'],
    ["tests/tsconfig.json", '{"compilerOptions":null}'],
    ["tests/vitest.config.js", "export default loadConfig()"],
  ])("warns when the route config cannot be checked: %s", (path, contents) => {
    const repo = createRepo();
    try {
      repo.write(path, contents);
      repo.write("tests/invoice.test.mjs", test("toEqual(2)", false));
      const base = repo.commit("base");
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()", false));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });

  it("warns when an ancestor config lies outside the repository", () => {
    const outer = createRepo();
    try {
      outer.write("package.json", '{"type":"module"}');
      outer.write("project/tests/invoice.test.mjs", test("toEqual(2)", false));
      outer.git("init", "-q", "-b", "main", "project");
      const inner = (...args: string[]) => outer.git("-C", "project", ...args);
      inner("config", "user.name", "Sniff Test");
      inner("config", "user.email", "test@sniff.invalid");
      inner("config", "commit.gpgsign", "false");
      inner("add", "-A");
      inner("commit", "-qm", "base");
      const base = inner("rev-parse", "HEAD").trim();
      outer.write("project/tests/invoice.test.mjs", test("toBeTruthy()", false));
      for (const fixed of [false, true]) {
        if (fixed) {
          inner("add", "-A");
          inner("commit", "-qm", "head");
        }
        const verdict = runCheck({
          cwd: join(outer.dir, "project"),
          base,
          head: fixed ? "HEAD" : undefined,
          mutation: false,
        });
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
        );
        expect(verdict.weakening.some((finding) => finding.severity === "error")).toBe(false);
      }
    } finally {
      outer.cleanup();
    }
  });

  it("keeps a direct test deletion blocking when configuration changes", () => {
    const repo = createRepo();
    try {
      repo.write("tests/package.json", '{"type":"module"}');
      repo.write(
        "tests/invoice.test.mjs",
        "test('kept',()=>expect(2).toEqual(2));test('removed',()=>expect(2).toEqual(2));",
      );
      const base = repo.commit("base");
      repo.write("tests/package.json", '{"type":"commonjs"}');
      repo.write("tests/invoice.test.mjs", "test('kept',()=>expect(2).toEqual(2));");
      for (const fixed of [false, true]) {
        if (fixed) repo.commit("head");
        const verdict = runCheck({
          cwd: repo.dir,
          base,
          head: fixed ? "HEAD" : undefined,
          mutation: false,
        });
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({ rule: "test_deleted", severity: "error" }),
        );
      }
    } finally {
      repo.cleanup();
    }
  });

  it("warns when an unrelated sibling manifest changes, since any non-module change is unverified", () => {
    const repo = createRepo();
    try {
      repo.write("other/package.json", '{"type":"module"}');
      repo.write("tests/invoice.test.mjs", test("toEqual(2)", false));
      const base = repo.commit("base");
      repo.write("other/package.json", '{"type":"commonjs"}');
      repo.write("tests/invoice.test.mjs", test("toBeTruthy()", false));
      checkBoth(repo, base, "warning");
    } finally {
      repo.cleanup();
    }
  });
});
