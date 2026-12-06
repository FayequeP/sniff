"use strict";
try {
  const dir = process.env.SNIFF_WITNESS_DIR;
  const { isMainThread } = require("node:worker_threads");
  if (dir && isMainThread && !process.env.SNIFF_WITNESS_CLAIMED) {
    const fs = require("node:fs");
    const path = require("node:path");
    const entry = fs
      .realpathSync(process.argv[1] || "")
      .split(path.sep)
      .join("/");
    const runner = /\/(?:jest|jest-cli)\/bin\/jest\.js$/.test(entry)
      ? "jest"
      : /\/vitest\/vitest\.mjs$/.test(entry)
        ? "vitest"
        : /\/mocha\/bin\/(?:mocha(?:\.js)?|_mocha)$/.test(entry)
          ? "mocha"
          : undefined;
    if (runner && path.isAbsolute(dir) && fs.statSync(dir).isDirectory()) {
      const manifest = path.join(
        path.dirname(entry),
        runner === "vitest" ? "." : "..",
        "package.json",
      );
      const version = String(JSON.parse(fs.readFileSync(manifest, "utf8")).version);
      const [major, minor] = version.split(".").map(Number);
      const report = path.join(dir, `${runner}-${process.pid}.json`);
      const flags =
        runner === "jest" && (major === 29 || major === 30)
          ? ["--json", `--outputFile=${report}`, "--testLocationInResults"]
          : runner === "vitest" && major >= 3 && major <= 5
            ? [
                "--reporter=default",
                "--reporter=json",
                `--outputFile.json=${report}`,
                "--includeTaskLocation",
              ]
            : runner === "mocha" &&
                ((major === 9 && minor >= 1) || major === 10 || major === 11) &&
                !/[,=]/.test(report)
              ? ["--reporter=json", `--reporter-option=output=${report}`]
              : undefined;
      const log = path.join(dir, "witness.log");
      process.env.SNIFF_WITNESS_CLAIMED = "1";
      fs.appendFileSync(
        log,
        `${JSON.stringify({ event: "start", pid: process.pid, runner, version, report: flags ? report : null })}\n`,
      );
      if (flags) process.argv.push(...flags);
      if (flags && runner === "mocha") {
        try {
          const Mocha = require(path.join(path.dirname(entry), "..", "lib", "mocha.js"));
          const load = Mocha.prototype.loadFilesAsync;
          // Records that each path was in the file list of a load batch that settled successfully.
          // A path already in Node's module cache resolves from the cache, so the record does not
          // show that its body or hooks ran again; a rejected batch records a load error instead.
          Mocha.prototype.loadFilesAsync = async function (...args) {
            let result;
            try {
              result = await load.apply(this, args);
            } catch (error) {
              try {
                fs.appendFileSync(
                  log,
                  `${JSON.stringify({ event: "load-error", pid: process.pid })}\n`,
                );
              } catch {}
              throw error;
            }
            const files = this.files.map((file) => path.resolve(file));
            fs.appendFileSync(
              log,
              `${JSON.stringify({ event: "files", pid: process.pid, files })}\n`,
            );
            return result;
          };
        } catch {}
      }
      process.on("exit", (code) => {
        try {
          fs.appendFileSync(log, `${JSON.stringify({ event: "exit", pid: process.pid, code })}\n`);
        } catch {}
      });
    }
  }
} catch {}
