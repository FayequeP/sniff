# Sniff CLI

Sniff is a TypeScript, JavaScript, and Python test-integrity gate that produces a versioned verdict for pull requests and coding agents.

```sh
npm install --save-dev @sniffci/cli
npx sniff check --base origin/main
```

Run Sniff from the project you want to check. Install the project's test dependencies and the relevant mutation engine yourself: StrykerJS for TypeScript and JavaScript, or mutmut for Python. The Python census supports pytest 7.2 through 9.x on Python versions supported by pytest, except that pytest 7.3.2 and later 7.3.x releases with configured `testpaths` are unverified.

For setup, supported runners, the verdict contract, limits, the GitHub Action, and MCP and hook integrations, see the [Sniff documentation](https://github.com/FayequeP/sniff#readme).
