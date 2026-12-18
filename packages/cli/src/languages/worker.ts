import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Language, Parser } from "web-tree-sitter";
import { scanRust } from "./rust/scan.js";

interface Request {
  grammars: string;
  language: "rust";
  files: { path: string; source: string }[];
}

const GRAMMAR = "tree-sitter-rust-0.24.2.wasm";
const GRAMMAR_SHA256 = "158bd555055271ba754f52574fc12c8d5c6aa7316fefeddd3fa563297f50d5c8";

const request = JSON.parse(readFileSync(0, "utf8")) as Request;
const runtime = join(request.grammars, "web-tree-sitter.wasm");
await Parser.init(existsSync(runtime) ? { locateFile: () => runtime } : undefined);
const loaded = (() => {
  try {
    const bytes = new Uint8Array(readFileSync(join(request.grammars, GRAMMAR)));
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest === GRAMMAR_SHA256) return { bytes, reason: null };
    return {
      bytes: null,
      reason: `${GRAMMAR} does not match its pinned sha256 (expected ${GRAMMAR_SHA256}, got ${digest})`,
    };
  } catch (error) {
    return { bytes: null, reason: `${GRAMMAR} could not be read: ${(error as Error).message}` };
  }
})();
const parser = new Parser();
if (loaded.bytes) parser.setLanguage(await Language.load(loaded.bytes));
const results = request.files.map(({ source }) => {
  if (!loaded.bytes) return `the Rust scanner failed: ${loaded.reason}`;
  try {
    return scanRust(parser, source);
  } catch (error) {
    return `the Rust scanner failed: ${(error as Error).message}`;
  }
});
process.stdout.write(JSON.stringify(results));
