import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.e2e.ts"],
    testTimeout: 30_000,
  },
});
