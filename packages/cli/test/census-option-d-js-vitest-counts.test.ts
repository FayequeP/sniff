import { afterEach, describe } from "vitest";
import { cleanupRepos, countDecisions } from "./helpers/option-d-js.js";

afterEach(cleanupRepos);

describe("vitest option D count decisions", () => countDecisions("vitest"));
