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
  const diff = execFileSync("git", ["diff", "--", ...paths], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  process.stdout.write(`::error title=stale::${encodeURIComponent((status + diff).slice(0, 30000)).replace(/%20/g, " ")}
`);
  process.exitCode = 1;
}
