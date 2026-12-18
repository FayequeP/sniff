import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Language, Parser } from "web-tree-sitter";
import { scanPhp } from "./php/scan.js";
import { scanRust } from "./rust/scan.js";
import type { TestFacts } from "./types.js";

interface Request {
  grammars: string;
  language: "rust" | "php";
  files: { path: string; source: string }[];
}

const GRAMMARS: Record<
  Request["language"],
  { wasm: string; label: string; scan: (parser: Parser, source: string) => TestFacts[] | string }
> = {
  rust: { wasm: "tree-sitter-rust.wasm", label: "Rust", scan: scanRust },
  php: { wasm: "tree-sitter-php_only.wasm", label: "PHP", scan: scanPhp },
};

const request = JSON.parse(readFileSync(0, "utf8")) as Request;
const runtime = join(request.grammars, "web-tree-sitter.wasm");
await Parser.init(existsSync(runtime) ? { locateFile: () => runtime } : undefined);
const parser = new Parser();
const grammar = GRAMMARS[request.language];
parser.setLanguage(
  await Language.load(new Uint8Array(readFileSync(join(request.grammars, grammar.wasm)))),
);
const results = request.files.map(({ source }) => {
  try {
    return grammar.scan(parser, source);
  } catch (error) {
    return `the ${grammar.label} scanner failed: ${(error as Error).message}`;
  }
});
process.stdout.write(JSON.stringify(results));
