import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";

const project = fileURLToPath(new URL("../../..", import.meta.url));
const inventoryFile = fileURLToPath(new URL("../third-party-inventory.json", import.meta.url));
const embeddedLicenses = fileURLToPath(new URL("../embedded-licenses", import.meta.url));
const legalName = /^(?:licen[cs]e|copying|notice|copyright)(?:[._-]|$)/i;
const permittedLicenses = ["MIT", "Apache-2.0", "ISC", "BSD-3-Clause", "Unicode-3.0"];
const digest = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

export function thirdPartyNotices(
  metafiles,
  {
    cwd = process.cwd(),
    projectRoot = project,
    inventory = JSON.parse(readFileSync(inventoryFile, "utf8")),
    licenseDirectory = embeddedLicenses,
  } = {},
) {
  if (inventory.version !== 1) throw new Error("Unsupported third-party inventory version");
  const packages = new Map();
  const seen = new Set();
  const seenMaps = new Set();
  const embedded = new Map();
  const firstParty = new Map([
    [realpathSync(join(projectRoot, "packages/action")), "@sniffci/action"],
    [realpathSync(join(projectRoot, "packages/cli")), "@sniffci/cli"],
  ]);

  for (const metafile of metafiles) {
    for (const input of Object.keys(metafile.inputs)) {
      const path = realpathSync(resolve(cwd, input));
      let directory = dirname(path);
      const ancestors = [];
      let manifest;
      while (true) {
        ancestors.push(directory);
        const manifestPath = join(directory, "package.json");
        if (existsSync(manifestPath)) {
          const candidate = JSON.parse(readFileSync(manifestPath, "utf8"));
          if (candidate.name && candidate.version) {
            manifest = candidate;
            break;
          }
        }
        const parent = dirname(directory);
        if (parent === directory) throw new Error(`Package root not found for ${input}`);
        directory = parent;
      }

      const own = firstParty.has(directory);
      const packageId = `${manifest.name}@${manifest.version}`;
      const key = `${packageId}/${relative(directory, path).split(sep).join("/")}`;
      if (
        own &&
        (firstParty.get(directory) !== manifest.name || manifest.license !== "FSL-1.1-MIT")
      ) {
        throw new Error(`Unreviewed first-party license for ${packageId}`);
      }
      if (!own && !permittedLicenses.includes(manifest.license)) {
        throw new Error(`Unreviewed license for ${packageId}: ${manifest.license}`);
      }
      if (!own) {
        const hash = digest(path);
        if (!inventory.inputs[key]) {
          throw new Error(
            `Unreviewed bundled input: ${key} (sha256 ${hash}); audit it before updating the inventory`,
          );
        }
        if (hash !== inventory.inputs[key]) {
          throw new Error(
            `Bundled input changed: ${key} (sha256 ${hash}); audit it before updating the inventory`,
          );
        }
        seen.add(key);
      }

      const references = inventory.embedded[key] ?? [];
      const mapPath = `${path}.map`;
      if (!own && existsSync(mapPath)) {
        const hash = digest(mapPath);
        if (!inventory.sourceMaps[key]) {
          throw new Error(
            `Unreviewed source map: ${key} (sha256 ${hash}); audit it before updating the inventory`,
          );
        }
        if (hash !== inventory.sourceMaps[key]) {
          throw new Error(
            `Source map changed: ${key} (sha256 ${hash}); audit it before updating the inventory`,
          );
        }
        seenMaps.add(key);
        const map = JSON.parse(readFileSync(mapPath, "utf8"));
        for (const source of map.sources ?? []) {
          if (!source.includes("node_modules/")) continue;
          const match = source.match(
            /(?:^|\/)node_modules\/\.pnpm\/([^/]+)\/node_modules\/((?:@[^/]+\/)?[^/]+)/,
          );
          if (!match) throw new Error(`Unreviewed source-map dependency in ${key}: ${source}`);
          const prefix = `${match[2].replace("/", "+")}@`;
          if (!match[1].startsWith(prefix))
            throw new Error(`Invalid source-map dependency in ${key}: ${source}`);
          const version = match[1].slice(prefix.length).split(/[_(]/)[0];
          const component = `${match[2]}@${version}`;
          if (!references.includes(component)) {
            throw new Error(`Unreviewed embedded component in ${key}: ${component}`);
          }
        }
      } else if (!own && inventory.sourceMaps[key]) {
        throw new Error(`Source map missing: ${key}`);
      }
      for (const component of references) {
        if (!inventory.components[component])
          throw new Error(`Missing embedded notice for ${component}`);
        const inputs = embedded.get(component) ?? new Set();
        inputs.add(key);
        embedded.set(component, inputs);
      }

      let record = packages.get(packageId);
      if (!record) {
        record = {
          directory,
          license: manifest.license,
          own,
          ancestors: new Set(),
          inputs: new Map(),
        };
        packages.set(packageId, record);
      }
      if (
        record.directory !== directory ||
        record.license !== manifest.license ||
        record.own !== own
      ) {
        throw new Error(`Conflicting package identity for ${packageId}`);
      }
      for (const ancestor of ancestors) record.ancestors.add(ancestor);
      const code = readFileSync(path, "utf8");
      const notices = [];
      if (extname(path) !== ".json") {
        const ast = parse(code, {
          sourceType: "unambiguous",
          allowReturnOutsideFunction: true,
          allowAwaitOutsideFunction: true,
          plugins: extname(path) === ".ts" ? ["typescript"] : [],
        });
        const groups = [];
        for (const comment of ast.comments ?? []) {
          const previous = groups.at(-1);
          if (
            previous &&
            /^\s*$/.test(code.slice(previous.end, comment.start)) &&
            comment.loc.start.line - previous.line <= 1
          ) {
            previous.end = comment.end;
            previous.line = comment.loc.end.line;
          } else {
            groups.push({ start: comment.start, end: comment.end, line: comment.loc.end.line });
          }
        }
        for (const group of groups) {
          const text = code.slice(group.start, group.end);
          if (
            /copyright|licen[cs]e|spdx|\b(?:adapted from|based (?:on|off of)|lifted from|influenced by|derived from|ported from)\b|https?:\/\/stackoverflow\.com\/|ISO 4217 alpha codes from/i.test(
              text,
            )
          ) {
            notices.push(text);
          }
        }
      }
      record.inputs.set(key, notices);
    }
  }

  for (const key of Object.keys(inventory.inputs))
    if (!seen.has(key)) throw new Error(`Unused reviewed input: ${key}`);
  for (const key of Object.keys(inventory.sourceMaps))
    if (!seenMaps.has(key)) throw new Error(`Unused reviewed source map: ${key}`);
  for (const key of Object.keys(inventory.embedded))
    if (!seen.has(key)) throw new Error(`Unused embedded input: ${key}`);
  for (const key of Object.keys(inventory.components))
    if (!embedded.has(key)) throw new Error(`Unused embedded component: ${key}`);

  const sections = [];
  for (const packageId of [...packages.keys()].sort()) {
    const record = packages.get(packageId);
    const inputs = [...record.inputs.keys()].sort();
    const files = [...record.ancestors]
      .flatMap((ancestor) =>
        readdirSync(ancestor, { withFileTypes: true })
          .filter((entry) => entry.isFile() && legalName.test(entry.name))
          .map((entry) =>
            relative(record.directory, join(ancestor, entry.name)).split(sep).join("/"),
          ),
      )
      .sort();
    if (!record.own && !files.some((file) => /^(?:licen[cs]e|copying)(?:[._-]|$)/i.test(file))) {
      throw new Error(`No license file found for ${packageId}`);
    }
    const contents = files.map((file) => {
      const text = readFileSync(join(record.directory, file), "utf8").trimEnd();
      if (!text) throw new Error(`Empty notice file for ${packageId}: ${file}`);
      return `--- ${file} ---\n${text}`;
    });
    if (record.own && !contents.length) {
      const license = readFileSync(join(projectRoot, "LICENSE"), "utf8").trimEnd();
      if (!license) throw new Error(`No first-party license for ${packageId}`);
      contents.push(`--- Repository LICENSE ---\n${license}`);
    }
    const comments = inputs.flatMap((input) =>
      record.inputs.get(input).map((text) => `--- Inline notice in ${input} ---\n${text}`),
    );
    sections.push(
      `${packageId} (${record.license})\n\n${inputs.map((input) => `Input: ${input}`).join("\n")}\n\n${[...contents, ...comments].join("\n\n")}`,
    );
  }
  for (const component of [...embedded.keys()].sort()) {
    const entry = inventory.components[component];
    if (!permittedLicenses.includes(entry.license) || basename(entry.file) !== entry.file) {
      throw new Error(`Unreviewed embedded license for ${component}`);
    }
    const path = join(licenseDirectory, entry.file);
    if (digest(path) !== entry.sha256) throw new Error(`Embedded license changed: ${component}`);
    const text = readFileSync(path, "utf8").trimEnd();
    if (!text) throw new Error(`Empty embedded license: ${component}`);
    sections.push(
      `${component} (${entry.license})\nLicense source: ${entry.source}\n\n${[
        ...embedded.get(component),
      ]
        .sort()
        .map((input) => `Input: ${input}`)
        .join("\n")}\n\n--- ${entry.file} ---\n${text}`,
    );
  }

  return [
    "Notices for the Sniff Action and its bundled third-party components.",
    "Notices are included as published by each package.",
    "Generated from the Action build graphs and reviewed inventory; do not edit by hand.",
    ...sections.map((section) => `\n${"=".repeat(80)}\n\n${section}`),
    "",
  ].join("\n");
}
