import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Language, Parser } from "web-tree-sitter";
import { scanJava, scanKotlin } from "./jvm/scan.js";
import { scanRust } from "./rust/scan.js";
import type { TestFacts } from "./types.js";

type ScannerLanguage = "rust" | "java" | "kotlin";

interface Request {
  grammars: string;
  language: ScannerLanguage;
  files: { path: string; source: string }[];
}

const GRAMMARS: Record<ScannerLanguage, string> = {
  rust: "tree-sitter-rust.wasm",
  java: "tree-sitter-java.wasm",
  kotlin: "tree-sitter-kotlin.wasm",
};

const SCANNERS: Record<ScannerLanguage, (parser: Parser, source: string) => TestFacts[] | string> =
  {
    rust: scanRust,
    java: scanJava,
    kotlin: scanKotlin,
  };

const request = JSON.parse(readFileSync(0, "utf8")) as Request;
const runtime = join(request.grammars, "web-tree-sitter.wasm");
await Parser.init(existsSync(runtime) ? { locateFile: () => runtime } : undefined);
const parsers = new Map<ScannerLanguage, Parser>();

async function parserFor(language: ScannerLanguage): Promise<Parser> {
  const cached = parsers.get(language);
  if (cached) return cached;
  const parser = new Parser();
  parser.setLanguage(
    await Language.load(new Uint8Array(readFileSync(join(request.grammars, GRAMMARS[language])))),
  );
  parsers.set(language, parser);
  return parser;
}

const results = await Promise.all(
  request.files.map(async ({ source }) => {
    try {
      return SCANNERS[request.language](await parserFor(request.language), source);
    } catch (error) {
      return `the ${request.language} scanner failed: ${(error as Error).message}`;
    }
  }),
);
process.stdout.write(JSON.stringify(results));
