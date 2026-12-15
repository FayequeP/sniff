import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Language, Parser } from "web-tree-sitter";
import { scanRust } from "./rust/scan.js";

interface Request {
  grammars: string;
  language: "rust";
  files: { path: string; source: string }[];
}

const request = JSON.parse(readFileSync(0, "utf8")) as Request;
const runtime = join(request.grammars, "web-tree-sitter.wasm");
await Parser.init(existsSync(runtime) ? { locateFile: () => runtime } : undefined);
const parser = new Parser();
parser.setLanguage(
  await Language.load(
    new Uint8Array(readFileSync(join(request.grammars, "tree-sitter-rust.wasm"))),
  ),
);
const results = request.files.map(({ source }) => {
  try {
    return scanRust(parser, source);
  } catch (error) {
    return `the Rust scanner failed: ${(error as Error).message}`;
  }
});
process.stdout.write(JSON.stringify(results));
