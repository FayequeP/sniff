# Sniff CLI

Sniff is a TypeScript, JavaScript, and Python test-integrity gate that produces a versioned verdict for pull requests and coding agents.

```sh
npm install --save-dev @sniffci/cli
npx sniff check --base origin/main
```

Run Sniff from the project you want to check. Install the project's test dependencies and the relevant mutation engine yourself: StrykerJS for TypeScript and JavaScript, or mutmut for Python. The Python scanner and mutmut workflow require Python 3.10 or newer. The pytest census requires Python 3.8 or newer and supports pytest 7.2 through 9.x on Python versions supported by the chosen pytest release, except that pytest 7.3.2 and later 7.3.x releases with configured `testpaths` are unverified.

Sniff runs on Node.js. Bun can install dependencies for supported Vitest and Jest projects, but native `bun:test` and running the CLI under Bun are unsupported.

For setup, supported runners, the verdict contract, limits, the GitHub Action, and MCP and hook integrations, see the [Sniff documentation](https://github.com/FayequeP/sniff#readme).
