import { readSync } from "node:fs";
import { parseArgs } from "node:util";

const MAX_INPUT_BYTES = 1_048_576;

export async function runHook(argv: string[]): Promise<number> {
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const chunk = Buffer.allocUnsafe(Math.min(65_536, MAX_INPUT_BYTES + 1 - total));
    const read = readSync(0, chunk, 0, chunk.length, null);
    if (read === 0) break;
    chunks.push(chunk.subarray(0, read));
    total += read;
    if (total > MAX_INPUT_BYTES) throw new Error("Hook input too large");
  }
  const input: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!input || typeof input !== "object" || !("stop_hook_active" in input)) {
    throw new Error("Invalid hook input");
  }
  if (input.stop_hook_active === true) return 0;
  if (input.stop_hook_active !== false) throw new Error("Invalid hook input");

  const { positionals, values } = parseArgs({
    args: argv,
    options: { base: { type: "string" }, "max-minutes": { type: "string" } },
    allowPositionals: true,
    strict: true,
  });
  if (positionals.length !== 1 || !["claude", "codex"].includes(positionals[0] ?? "")) {
    throw new Error("Invalid hook client");
  }
  const rawMinutes = values["max-minutes"];
  const maxMinutes = rawMinutes === undefined ? 1 : Number(rawMinutes);
  if (rawMinutes?.trim() === "" || !Number.isFinite(maxMinutes) || maxMinutes <= 0) {
    throw new Error("Invalid hook budget");
  }
  const mode = process.env.SNIFF_HOOK_MODE;
  if (mode !== undefined && mode !== "fast" && mode !== "full") {
    throw new Error("Invalid hook mode");
  }
  const { runCheck } = await import("./check.js");
  const verdict = runCheck({
    cwd: process.cwd(),
    base: values.base,
    mutation: mode === "full",
    maxMinutes,
    presentation: true,
    quietEngineOutput: true,
  });
  if (verdict.status === "fail") {
    const { renderFixPrompt } = await import("./prompt.js");
    process.stdout.write(
      `${JSON.stringify({ decision: "block", reason: renderFixPrompt(verdict) })}\n`,
    );
  } else if (verdict.status === "error" || verdict.status === "budget_exceeded") {
    process.stdout.write(
      `${JSON.stringify({ systemMessage: "Sniff could not complete the Stop hook; run sniff check manually." })}\n`,
    );
  }
  return 0;
}
