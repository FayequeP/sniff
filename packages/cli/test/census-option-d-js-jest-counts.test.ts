import { afterEach, describe } from "vitest";
import { cleanupRepos, countDecisions } from "./helpers/option-d-js.js";

afterEach(cleanupRepos);

describe("jest option D count decisions", () => countDecisions("jest"));
