import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);

// src/main.ts
import { fileURLToPath } from "node:url";
var operation = process.env.INPUT_OPERATION?.trim() || "analysis";
if (operation === "analysis") {
  await import("./action.js");
} else if (operation === "comment-guard" || operation === "comment-publish") {
  const { runComment } = await import("./comment.js");
  await runComment(operation);
} else if (operation === "gate-guard") {
  const { runGate } = await import("./gate.js");
  await runGate(fileURLToPath(new URL("./cli/dist/main.js", import.meta.url)));
} else if (operation === "deletion-evidence" || operation === "deletion-gate") {
  const { runDeletionCheck } = await import("./deletions.js");
  await runDeletionCheck(operation === "deletion-evidence" ? "evidence" : "deletions");
} else {
  process.stdout.write("::error::Unsupported Sniff Action operation.\n");
  process.exitCode = 1;
}
