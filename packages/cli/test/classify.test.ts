import { describe, expect, it } from "vitest";
import { createClassifier } from "../src/classify.js";

const classify = createClassifier();

describe("createClassifier", () => {
  it.each([
    ["src/pricing.ts", "ts", "source"],
    ["src/view.tsx", "ts", "source"],
    ["lib/a.mjs", "js", "source"],
    ["lib/b.cjs", "js", "source"],
    ["app/cart.py", "py", "source"],
    ["src/pricing.test.ts", "ts", "test"],
    ["pricing.spec.jsx", "js", "test"],
    ["src/__tests__/helpers.ts", "ts", "test"],
    ["tests/test_cart.py", "py", "test"],
    ["test_root.py", "py", "test"],
    ["app/cart_test.py", "py", "test"],
    ["tests/unit/helpers.py", "py", "test"],
    ["conftest.py", "py", "test"],
    ["pkg/conftest.py", "py", "test"],
  ])("%s is %s %s", (path, language, role) => {
    expect(classify(path)).toEqual({ language, role });
  });

  it.each([
    "vitest.config.ts",
    "packages/web/vitest.config.mts",
    "jest.config.js",
    "jest.config.cjs",
    "stryker.config.mjs",
    "stryker.conf.js",
    "e2e/playwright.config.ts",
  ])("treats %s as test config, never source", (path) => {
    expect(classify(path)?.role).toBe("config");
    expect(createClassifier(["nothing/**"])(path)?.role).toBe("config");
  });

  it.each(["README.md", "src/types.d.ts", "src/types.d.mts", "Makefile", "logo.png", "src/py"])(
    "ignores %s",
    (path) => {
      expect(classify(path)).toBeUndefined();
    },
  );

  it("lets custom test globs replace the defaults", () => {
    const custom = createClassifier(["checks/**"]);
    expect(custom("checks/a.ts")?.role).toBe("test");
    expect(custom("src/a.test.ts")?.role).toBe("source");
  });
});
