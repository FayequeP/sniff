# Using Sniff with coding agents

Sniff exposes `sniff_check` as a local MCP tool and provides Stop hooks for Claude Code and Codex. Run the agent from the Git working tree you want to check. Sniff uses the project's test and mutation tooling; install the relevant dependencies in that project before running mutation checks.

**Publication status:** `@sniffci/cli` is not yet published. Publication is planned for M10, so the `npx` commands below will work only after that release. To try the current checkout first, use the [local build smoke test](#local-build-smoke-test). The CLI requires Node `^22.18.0 || >=24.11.0`.

## Claude Code

From a checkout of this repository, validate and load the plugin for a session:

```sh
claude plugin validate ./plugin
claude --plugin-dir "$(pwd)/plugin"
```

The plugin starts the `sniff` MCP server and registers a Stop hook. In Claude Code, use `/mcp` to check the server and ask Claude to call `sniff_check`. To check a different repository, start Claude in that repository and pass the absolute path to this checkout's `plugin` directory. The `--plugin-dir` flag loads the plugin for that session; it is not a marketplace installation.

## Codex

Add the MCP server to `~/.codex/config.toml`, or to `.codex/config.toml` in a trusted project:

```toml
[mcp_servers.sniff]
command = "npx"
args = ["-y", "@sniffci/cli@0", "mcp"]
startup_timeout_sec = 120
tool_timeout_sec = 900
```

The 900-second limit is per MCP tool call, not a Sniff run budget. The separate startup timeout allows time for `npx` to start; a first package download can still exceed it.

To run Sniff when Codex stops, add the following to `.codex/hooks.json` in the project. Merge it with any existing hooks rather than replacing them:

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "npx -y @sniffci/cli@0 hook codex --max-minutes 1",
            "timeout": 120
          }
        ]
      }
    ]
  }
}
```

Codex loads project configuration and hooks only for trusted projects. In an interactive session, open `/hooks`, review the command and trust it before expecting it to run. A new or changed hook needs review again; avoid registering the same hook in multiple configuration sources. Hooks are enabled by default in current Codex releases, but can be disabled by user or managed policy.

## Behavior and options

`sniff_check` accepts optional `base`, `mutation`, and `maxMinutes` arguments. By default it compares the working tree with the merge-base of `origin/HEAD`, runs mutation checks, and uses Sniff's default 10-minute POSIX run budget. Set `base` if that ref is unavailable or a different comparison is needed; set `mutation` to `false` for weakening checks only. `maxMinutes` is an integer from 1 to 30. Increase the client's tool timeout beyond the chosen budget, with room for startup and cleanup.

Incomplete checks, including unverified test analysis, set the MCP tool result's `isError` flag while retaining the structured verdict. A completed check that finds a test weakness returns a failing verdict without a tool execution error. Error messages contain fixed guidance; run `sniff check` locally to inspect detailed diagnostics on stderr, and review that output before sharing it.

Both Stop hooks default to weakening checks only, with a one-minute run budget. Set `SNIFF_HOOK_MODE=full` in the environment used to launch the agent to include mutation checks. Hook commands also accept `--base <ref>` and `--max-minutes <minutes>`; change the hook configuration if the default ref or budget is unsuitable. Keep the client hook `timeout` in seconds larger than the Sniff budget in minutes, allowing extra time for `npx` startup and cleanup. The supplied 120-second timeout and one-minute budget do not guarantee time for a slow initial package download.

A failing check asks the agent to continue with a fix prompt. When the client reports `stop_hook_active`, Sniff allows the next stop without rerunning the check, preventing a loop. A pass or skip allows stopping; errors and budget expiry also allow stopping rather than trapping the agent. Check the output or run Sniff separately if the hook reports a problem.

Explicit run budgets rely on POSIX process-group supervision and are not supported on native Windows. MCP always supplies a budget, so `sniff_check` returns an error there. The packaged hooks also set a budget and will allow stopping with safe guidance rather than performing a check. Run the agent and Sniff on Linux or macOS, including a Linux environment such as WSL, for MCP and these hooks. On budget expiry Sniff attempts to clean up descendants, but processes that deliberately detach can escape cleanup.

Review the plugin and hooks before enabling them: they execute local project tooling, and `@sniffci/cli@0` can resolve to a newer 0.x release over time. Don't run untrusted project code with privileged credentials. Output masking is best effort; review results before sharing them.

## Local build smoke test

Until M10 publishes the package, use a clean checkout containing the M9 CLI implementation. This builds only the CLI and creates a temporary plugin copy whose commands use that build instead of the registry:

```sh
pnpm install --frozen-lockfile
pnpm --filter @sniffci/cli build
export SNIFF_LOCAL_CLI="$(pwd)/packages/cli/dist/main.js"
node "$SNIFF_LOCAL_CLI" --version

scratch="$(mktemp -d)"
cp -R plugin "$scratch/sniff"
cp README.md LICENSE "$scratch/sniff/"
cat > "$scratch/sniff/.mcp.json" <<'JSON'
{
  "mcpServers": {
    "sniff": {
      "command": "node",
      "args": ["${SNIFF_LOCAL_CLI}", "mcp"]
    }
  }
}
JSON
cat > "$scratch/sniff/hooks/hooks.json" <<'JSON'
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$SNIFF_LOCAL_CLI\" hook claude --max-minutes 1",
            "timeout": 120
          }
        ]
      }
    ]
  }
}
JSON
claude plugin validate "$scratch/sniff"
printf '{"stop_hook_active":true}\n' | node "$SNIFF_LOCAL_CLI" hook claude --max-minutes 1
claude --plugin-dir "$scratch/sniff"
```

Keep `SNIFF_LOCAL_CLI` exported when starting Claude. The guard command should exit successfully without running a check. In the authenticated Claude session, check `/mcp`, ask for `sniff_check`, and exercise a Stop event against a suitable working-tree change. For Codex, use the absolute path in the MCP `args` with `command = "node"`, and replace the hook command with `node "$SNIFF_LOCAL_CLI" hook codex --max-minutes 1` (JSON-escape the quotes). Review the changed hook in `/hooks`. Remove the temporary plugin directory after the session.

References: [Claude Code plugins](https://code.claude.com/docs/en/plugins), [Claude Code hooks](https://code.claude.com/docs/en/hooks), [Codex MCP](https://developers.openai.com/codex/mcp), and [Codex hooks](https://developers.openai.com/codex/hooks).
