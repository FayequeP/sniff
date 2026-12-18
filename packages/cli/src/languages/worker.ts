import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Language, Parser } from "web-tree-sitter";
import { scanRuby } from "./ruby/scan.js";
import { scanRust } from "./rust/scan.js";
import type { TestFacts } from "./types.js";

interface Request {
  grammars: string;
  language: "rust" | "ruby";
  files: { path: string; source: string }[];
}

const SCANNERS: Record<
  Request["language"],
  { grammar: string; label: string; scan: (parser: Parser, source: string) => TestFacts[] | string }
> = {
  rust: { grammar: "tree-sitter-rust.wasm", label: "Rust", scan: scanRust },
  ruby: { grammar: "tree-sitter-ruby.wasm", label: "Ruby", scan: scanRuby },
};

const request = JSON.parse(readFileSync(0, "utf8")) as Request;
const runtime = join(request.grammars, "web-tree-sitter.wasm");
await Parser.init(existsSync(runtime) ? { locateFile: () => runtime } : undefined);
const parser = new Parser();
const scanner = SCANNERS[request.language];
parser.setLanguage(
  await Language.load(new Uint8Array(readFileSync(join(request.grammars, scanner.grammar)))),
);
const results = request.files.map(({ source }) => {
  try {
    return scanner.scan(parser, source);
  } catch (error) {
    return `the ${scanner.label} scanner failed: ${(error as Error).message}`;
  }
});
process.stdout.write(JSON.stringify(results));
