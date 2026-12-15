import { rustAdapter } from "./rust/index.js";
import type { AdapterLanguage, LanguageAdapter } from "./types.js";

export const ADAPTERS: LanguageAdapter[] = [rustAdapter];

export function adapterFor(path: string): LanguageAdapter | undefined {
  const dot = path.lastIndexOf(".");
  if (dot < 0 || dot < path.lastIndexOf("/")) return undefined;
  const extension = path.slice(dot + 1);
  return ADAPTERS.find((adapter) => adapter.extensions.includes(extension));
}

export function adapterForLanguage(language: string | undefined): LanguageAdapter | undefined {
  return ADAPTERS.find((adapter) => adapter.id === language);
}

export function adapterForRunner(runner: string | undefined): LanguageAdapter | undefined {
  return ADAPTERS.find((adapter) => adapter.runner === runner);
}

export function isAdapterLanguage(language: string | undefined): language is AdapterLanguage {
  return adapterForLanguage(language) !== undefined;
}

export function isAdapterRunnerConfig(path: string): boolean {
  return ADAPTERS.some((adapter) => adapter.isRunnerConfig(path));
}
