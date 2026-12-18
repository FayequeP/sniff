import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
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

export async function scanBatch(
  request: { language: ScannerLanguage; files: { path: string; source: string }[] },
  loadGrammar: (language: ScannerLanguage) => Promise<Language>,
): Promise<(TestFacts[] | string)[]> {
  const grammars = new Map<ScannerLanguage, Promise<Language>>();
  const grammar = (language: ScannerLanguage): Promise<Language> => {
    const cached = grammars.get(language);
    if (cached) return cached;
    const loading = loadGrammar(language);
    grammars.set(language, loading);
    return loading;
  };
  return Promise.all(
    request.files.map(async ({ source }) => {
      try {
        const parser = new Parser();
        parser.setLanguage(await grammar(request.language));
        return SCANNERS[request.language](parser, source);
      } catch (error) {
        return `the ${request.language} scanner failed: ${(error as Error).message}`;
      }
    }),
  );
}

async function main(): Promise<void> {
  const request = JSON.parse(readFileSync(0, "utf8")) as Request;
  const runtime = join(request.grammars, "web-tree-sitter.wasm");
  await Parser.init(existsSync(runtime) ? { locateFile: () => runtime } : undefined);
  const results = await scanBatch(request, (language) =>
    Language.load(new Uint8Array(readFileSync(join(request.grammars, GRAMMARS[language])))),
  );
  process.stdout.write(JSON.stringify(results));
}

if (process.argv[1] && basename(process.argv[1]) === "worker.js") await main();
