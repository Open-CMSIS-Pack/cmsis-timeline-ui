# CI and package delivery

## Workflows

Actions are pinned to commit SHAs. Jobs use read-only repository access except for the security jobs that upload analysis results to GitHub code scanning. Pull requests do not require repository secrets.

| Workflow | Runs on | Purpose |
| --- | --- | --- |
| Package CMSIS Timeline UI | Pushes to main, pull requests targeting main, manual dispatch | Run the tests, then build the viewer with production dependencies and upload its npm archive as an Actions artifact. |
| CodeQL | Main pushes, pull requests to main, weekly, manual dispatch | Scan JavaScript and TypeScript throughout the repository with extended security queries. |
| Dependency Review | Pull requests | Reject newly introduced dependencies with known vulnerabilities of low severity or higher. |
| Markdown | Documentation changes, manual dispatch, nightly caller | Lint Markdown and check links. |
| Nightly | Daily at 05:17 UTC, manual dispatch | Run tests, verify notices, build the npm archive and both demos on Linux, Windows and macOS; check documentation. |
| Scorecard security | Main pushes, branch protection changes, weekly, manual dispatch | Report repository supply-chain security practices. |
| TPIP | Main pushes, pull requests, manual dispatch | Verify the reviewed dependency inventory and complete license texts using `npm run tpip:check`. |

TPIP fails when the checked-in report or notices are stale. Review dependency and license changes, then run `npm run tpip` and commit the resulting files. CI does not approve dependencies or commit generated changes to contributor branches.

CodeQL uses an advanced workflow setup. If GitHub's default CodeQL setup is already enabled, switch it to advanced setup before using this workflow. Dependency Review requires the repository's dependency graph to be enabled. These workflows can be used for public repositories without adding a paid private-repository security license. See [CodeQL configuration](https://docs.github.com/en/code-security/reference/code-scanning/workflow-configuration-options) and [Dependency Review setup](https://github.com/actions/dependency-review-action).

## Why Scorecard is included

[OpenSSF Scorecard](https://scorecard.dev/) checks practices such as code review, branch protection, pinned actions, workflow permissions, dependency updates, security policy and automated security testing. These checks help consumers assess the maintenance and supply-chain risks of a public library. They complement source vulnerability analysis and dependency review.

Scorecard is optional: building, releasing and consuming the npm package do not depend on it. No repository-specific requirement for it was found. It is included as an advisory report, without a minimum score that blocks releases. Findings need interpretation; a low score is not proof of an exploitable vulnerability.

The workflow uses the default GitHub token and uploads SARIF to GitHub's code-scanning dashboard. It does not publish results to OpenSSF's separate API (`publish_results: false`) or request an OIDC token. Some branch-protection details may be unavailable with the default token. A public OpenSSF badge could be enabled later by setting `publish_results: true` and granting `id-token: write` to this job, following the [action's publishing instructions](https://github.com/ossf/scorecard-action#publishing-results).

## Package delivery

Use versioned GitHub release assets for the public npm package. npm supports [tarball URL dependencies](https://docs.npmjs.com/cli/v11/using-npm/package-spec/), so another repository does not need Artifactory, GitHub Packages or npm registry publication to consume it.

The release inspected on 2026-12-15, [0.1.0](https://github.com/Open-CMSIS-Pack/cmsis-timeline-ui/releases/tag/0.1.0), contains `cmsis-timeline-ui.zip`, without a directly attached `.tgz`. The package workflow creates the correct npm archive but stores it only as an Actions artifact. Actions artifacts expire and downloading them requires signed-in repository read access; they are build outputs, not stable dependency URLs. See [GitHub's artifact documentation](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts).

The [viewer manifest](../packages/viewer-ui/package.json) defines the npm package version. The archive name and TPIP report use that version. The local extensions and example backends have independent versions.

1. From the repository root, run `npm ci`, review any dependency changes, then run `npm run release:prepare -- <version>`. Replace `<version>` with the exact release number without a `v` prefix. This updates the viewer manifest and regenerates the TPIP report and notices. Review and commit the changes. The command does not commit, tag or publish.
2. From a clean checkout of that release commit, use Node.js 22 and run `npm ci`, `npm test`, `npm run tpip:check` and `npm run package`.
3. Check the resulting `artifacts/cmsis-timeline-ui-<version>.tgz` in a consuming application, including its JavaScript, styles, fonts and license notices.
4. Use the exact viewer version as the Git tag. The package workflow checks that the release tag matches the manifest. Create a draft GitHub release for that tag and attach the raw `.tgz` before publishing. If using an Actions artifact, verify that it was built from the tagged commit and extract the archive from the ZIP wrapper.
5. Publish the release once reviewed. Keep published tags and assets unchanged; deliver fixes under a new version. If an existing release is immutable and lacks the asset, create a new version.

Once the release includes the raw archive, replace both occurrences of `<version>` with the same release number and run this command in the consuming application.

```sh
npm install "https://github.com/Open-CMSIS-Pack/cmsis-timeline-ui/releases/download/<version>/cmsis-timeline-ui-<version>.tgz"
```

The resulting dependency pins the archive URL.

```json
{
  "dependencies": {
    "cmsis-timeline-ui": "https://github.com/Open-CMSIS-Pack/cmsis-timeline-ui/releases/download/<version>/cmsis-timeline-ui-<version>.tgz"
  }
}
```

Commit the consumer's lockfile to retain the resolved URL and integrity hash. The nightly workflow uploads temporary validation artifacts without publishing releases.

GitHub's automatic source archives and Git URL dependencies address the root workspace, not the built package under `packages/viewer-ui`. They are not substitutes for the generated npm archive. The package's [`private: true`](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#private) prevents registry publication; it does not prevent installing the archive or imply that this repository is private.

Artifactory would be useful if an internal consumer requires an approved registry, mirror or retention policy. Registry publication would also enable semver ranges. Delivery through GitHub release assets requires no registry credentials or publication workflow.
