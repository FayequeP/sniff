import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  runCheck
} from "./chunk-YWW5KKSV.js";
import "./chunk-CV3GDCCJ.js";
import {
  renderFixPrompt
} from "./chunk-C7UCCJNQ.js";
import "./chunk-YVZDDFKO.js";
import "./chunk-IVGYVJ36.js";
import "./chunk-YXJWSRQE.js";
import "./chunk-OYMCMUYA.js";
import "./chunk-XU6PEG7S.js";
import "./chunk-USAXFH7X.js";
import "./chunk-BLDJT6XW.js";
import "./chunk-EBUMQO4B.js";
import "./chunk-2ISY3QXT.js";
import "./chunk-L7PAYJ54.js";
import "./chunk-WX5NAWU6.js";

// ../cli/src/hook.ts
import { readSync } from "node:fs";
import { parseArgs } from "node:util";
var MAX_INPUT_BYTES = 1048576;
function runHook(argv) {
  const chunks = [];
  let total = 0;
  while (true) {
    const chunk = Buffer.allocUnsafe(Math.min(65536, MAX_INPUT_BYTES + 1 - total));
    const read = readSync(0, chunk, 0, chunk.length, null);
    if (read === 0) break;
    chunks.push(chunk.subarray(0, read));
    total += read;
    if (total > MAX_INPUT_BYTES) throw new Error("Hook input too large");
  }
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!input || typeof input !== "object" || !("stop_hook_active" in input)) {
    throw new Error("Invalid hook input");
  }
  if (input.stop_hook_active === true) return 0;
  if (input.stop_hook_active !== false) throw new Error("Invalid hook input");
  const { positionals, values } = parseArgs({
    args: argv,
    options: { base: { type: "string" }, "max-minutes": { type: "string" } },
    allowPositionals: true,
    strict: true
  });
  if (positionals.length !== 1 || !["claude", "codex"].includes(positionals[0] ?? "")) {
    throw new Error("Invalid hook client");
  }
  const rawMinutes = values["max-minutes"];
  const maxMinutes = rawMinutes === void 0 ? 1 : Number(rawMinutes);
  if (rawMinutes?.trim() === "" || !Number.isFinite(maxMinutes) || maxMinutes <= 0) {
    throw new Error("Invalid hook budget");
  }
  const mode = process.env.SNIFF_HOOK_MODE;
  if (mode !== void 0 && mode !== "fast" && mode !== "full") {
    throw new Error("Invalid hook mode");
  }
  const verdict = runCheck({
    cwd: process.cwd(),
    base: values.base,
    mutation: mode === "full",
    maxMinutes,
    presentation: true,
    quietEngineOutput: true
  });
  if (verdict.status === "fail") {
    process.stdout.write(
      `${JSON.stringify({ decision: "block", reason: renderFixPrompt(verdict) })}
`
    );
  } else if (verdict.status === "error" || verdict.status === "budget_exceeded") {
    process.stdout.write(
      `${JSON.stringify({ systemMessage: "Sniff could not complete the Stop hook; run sniff check manually." })}
`
    );
  }
  return 0;
}
export {
  runHook
};
