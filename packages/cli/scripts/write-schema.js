import { writeFileSync } from "node:fs";
import { verdictJsonSchema } from "../dist/verdict.js";

writeFileSync(
  new URL("../../../schema/verdict.v1.json", import.meta.url),
  `${JSON.stringify(verdictJsonSchema(), null, 2)}\n`,
);
