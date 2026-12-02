# Sniff 1.0.1

This compatibility release fixes two failures observed on Python CI runners:

- Linux process supervision works on slim images without the `ps` utility when the process filesystem is available. Sniff reports an actionable error when it cannot safely inspect processes.
- The Python census no longer depends on a pytest discovery method missing from pytest 7.2.1. It requires Python 3.8 or newer and supports pytest 7.2 through 9.x on Python versions supported by the chosen pytest release; the Python scanner and mutmut workflow require Python 3.10 or newer. pytest 7.3.2 and later 7.3.x releases with configured `testpaths` remain unverified because of an upstream conftest-loading regression. CI covers 7.2.1, 7.4.4, 8.4.2, and 9.2.0 and the 7.3.2 safeguard on Python 3.11.
- A mutmut run with missing or incomplete result metadata is reported as an error instead of being mistaken for a run with no mutants.

The [1.0.0 security notes](release-notes-v1.0.0.md#security) also apply to this release. See the [README](../README.md) for setup and limitations.
