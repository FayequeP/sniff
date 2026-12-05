import { execFileSync } from "node:child_process";

const paths = process.argv.slice(2);
const status = execFileSync(
  "git",
  ["status", "--porcelain", "--untracked-files=all", "--", ...paths],
  {
    encoding: "utf8",
  },
);
if (status) {
  process.stderr.write(
    `Generated files are stale or untracked; run pnpm build and commit them:\n${status}`,
  );
  process.exitCode = 1;
}
