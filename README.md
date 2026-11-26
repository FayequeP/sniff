# Sniff

Sniff is a test-integrity gate for pull requests: it runs real mutation testing (StrykerJS for TypeScript and JavaScript, mutmut for Python) on only the lines a change touches, statically flags deleted, skipped, or weakened tests, and emits one versioned JSON verdict plus a fix prompt, which a GitHub Action posts as a check run and an MCP server and stop hook hand back to coding agents.
