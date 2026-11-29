# Sniff 1.0.0

Sniff is a TypeScript and Python test-integrity gate with a versioned verdict, a GitHub Action, a CLI, MCP support, and agent hooks. See the [README](https://github.com/FayequeP/sniff#readme) for setup, requirements, and limits.

## Security

The MCP SDK `@modelcontextprotocol/server@2.4.0` bundles `fast-uri@3.1.8`, which is affected by [GHSA-wjr9-j795-jxcr](https://github.com/advisories/GHSA-wjr9-j795-jxcr), [GHSA-w74x-v6f9-j3xg](https://github.com/advisories/GHSA-w74x-v6f9-j3xg), [GHSA-xhq7-xmqj-769h](https://github.com/advisories/GHSA-xhq7-xmqj-769h), and [GHSA-333x-w4r6-6crp](https://github.com/advisories/GHSA-333x-w4r6-6crp). Review and runtime probes found no exposed path through Sniff's current static-schema MCP tool or normal Action execution; this is a scoped finding, not a general security guarantee. The affected code is embedded in the SDK, so a package override cannot replace it. Upgrade the SDK and rebuild the Action after the SDK publishes its [merged fix](https://github.com/modelcontextprotocol/typescript-sdk/pull/3108).
