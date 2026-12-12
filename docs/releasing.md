# Releasing @sniffci/cli

Releases publish through npm trusted publishing (OIDC) and staged publishing. CI uses short-lived OIDC credentials instead of a stored, long-lived npm token. The tarball reaches npm staging before approval and becomes public only after a maintainer approves it with 2FA.

1. Merge the release commit to `main` with `packages/cli/package.json` at the new version.
2. Push the exact tag `vX.Y.Z` on that commit.
3. The [Release workflow](../.github/workflows/release.yml) runs:
   - `pack` (Namespace, read-only): checks that the tag is an exact `vX.Y.Z`, that the commit is an ancestor of `origin/main`, and that `@sniffci/cli` is public at that version; then builds, checks generated files, packs, checks the packlist, and uploads the tarball with its SHA-256.
   - `stage` (GitHub-hosted, the only job with `id-token: write`): verifies the SHA-256 and runs `npm stage publish` with provenance on Node 24 and npm 11.15.0 or later. npm accepts trusted publishing and provenance only from GitHub-hosted runners, so this job cannot run on Namespace.
4. Review the staged version on npmjs.com under Staged Packages (or `npm stage view` / `npm stage download`), then approve it with 2FA. The approved version takes the `latest` dist-tag.
5. Move the `v1` Action tag to the release commit and create the GitHub release from `docs/release-notes-vX.Y.Z.md`.

A staged version reserves its version number. To redo a release, reject the staged version with `npm stage reject` before staging it again. A patch to an older line, which is not the highest version, needs an explicit `--tag`.

The npmjs.com configuration this workflow depends on: the package's trusted publisher is GitHub Actions, `FayequeP/sniff`, workflow `release.yml`, no environment, allowed actions limited to `npm stage publish`; publishing access is "Require two-factor authentication and disallow tokens".
