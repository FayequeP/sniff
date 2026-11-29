import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

export function thirdPartyNotices(metafiles, cwd = process.cwd()) {
  const directories = new Map();
  for (const metafile of metafiles) {
    for (const input of Object.keys(metafile.inputs)) {
      const path = realpathSync(resolve(cwd, input));
      const parts = path.split(sep);
      const index = parts.lastIndexOf("node_modules");
      if (index === -1) continue;
      const end = index + (parts[index + 1]?.startsWith("@") ? 3 : 2);
      const root = parts.slice(0, end).join(sep);
      const ancestors = directories.get(root) ?? new Set();
      for (let directory = dirname(path); ; directory = dirname(directory)) {
        ancestors.add(directory);
        if (directory === root) break;
        if (dirname(directory) === directory)
          throw new Error(`Package root not found for ${input}`);
      }
      directories.set(root, ancestors);
    }
  }

  const packages = new Map();
  for (const [directory, ancestors] of directories) {
    const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
    const id = `${manifest.name}@${manifest.version}`;
    if (!["MIT", "Apache-2.0", "ISC"].includes(manifest.license)) {
      throw new Error(`Unreviewed license for ${id}: ${manifest.license}`);
    }
    const files = [...ancestors]
      .flatMap((ancestor) =>
        readdirSync(ancestor, { withFileTypes: true })
          .filter(
            (entry) =>
              entry.isFile() &&
              /^(?:licen[cs]e|copying|notice|copyright)(?:[._-]|$)/i.test(entry.name),
          )
          .map((entry) => relative(directory, join(ancestor, entry.name)).split(sep).join("/")),
      )
      .sort();
    if (!files.some((file) => /^(?:licen[cs]e|copying)(?:[._-]|$)/i.test(file))) {
      throw new Error(`No license file found for ${id}`);
    }
    const contents = files.map((file) => {
      const text = readFileSync(join(directory, file), "utf8").trimEnd();
      if (!text) throw new Error(`Empty notice file for ${id}: ${file}`);
      return `--- ${file} ---\n${text}`;
    });
    const section = `${id} (${manifest.license})\n\n${contents.join("\n\n")}`;
    if (packages.has(id) && packages.get(id) !== section) {
      throw new Error(`Conflicting license files for ${id}`);
    }
    packages.set(id, section);
  }

  return [
    "Third-party notices for dependencies bundled in the Sniff Action.",
    "These notices apply to the listed components, not Sniff's own code.",
    "Generated from the Action build graphs; do not edit by hand.",
    ...[...packages.keys()].sort().map((id) => `\n${"=".repeat(80)}\n\n${packages.get(id)}`),
    "",
  ].join("\n");
}
