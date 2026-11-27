import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const hasFocusPlugin =
  spawnSync("python3", ["-c", "import pytest_autofocus.plugin"], { encoding: "utf8" }).status === 0;
let repo: Repo | undefined;

afterEach(() => repo?.cleanup());

describe.skipIf(!hasFocusPlugin)("pytest focus census", { timeout: 60_000 }, () => {
  it("reports observed focus even when the plugin deselects other tests", () => {
    repo = createRepo();
    repo.write("pytest.ini", "[pytest]\naddopts = -p no:only --auto-focus\n");
    const source =
      "import pytest\n\ndef test_one():\n    assert True\n\ndef test_two():\n    assert True\n";
    repo.write("tests/test_focus.py", source);
    const base = repo.commit("base");
    repo.write(
      "tests/test_focus.py",
      source.replace("def test_one():", "@pytest.mark.focus\ndef test_one():"),
    );
    const head = repo.commit("focus");
    const result = runCheck({ cwd: repo.dir, base, head, mutation: false });
    expect(result.status).toBe("error");
    expect(result.error?.code).toBe("census_unverified");
    expect(result.weakening).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rule: "test_focused", severity: "error" }),
        expect.objectContaining({ rule: "census_unverified", severity: "warning" }),
      ]),
    );
  });
});
