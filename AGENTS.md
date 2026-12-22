# Codex guide for CMSIS Timeline UI

This repository provides the reusable browser viewer and reference integrations.
Start with the [repository guide](README.md) and [system architecture](SystemSpec.md#system-architecture).

## Development workflow

1. Inspect `git status --short --branch`, staged and unstaged changes. Preserve unrelated work.
2. Before editing, read the relevant specifications, architecture, reference datasets, acceptance
   criteria and existing tests. Identify the affected requirements and expected results.
3. Check for ambiguity or conflicts across specifications, tests and the request. Describe any
   material conflict and its impact. Ask for a decision if the agreed behavior is unclear.
   Continue independent work while the affected decision is open.
4. Implement only agreed functionality. Keep the change focused. Track defects, open decisions
   and implementation progress in GitHub Issues. Keep specifications independent of delivery status.
5. Add an automated test for every new requirement. For a defect, reproduce it with a failing
   regression test before fixing it. Map each test to a requirement, reproducible input and
   explicit expected result. If automation is blocked, report the gap and provide a repeatable
   manual check. Do not count manual coverage as automated coverage.
6. Run every applicable verification step below. Stage, commit, push or open a pull request only
   when requested.

## Review and acceptance

Review specifications, architecture, reference datasets and acceptance criteria as rigorously as code.
Check boundary conditions, units, timing and failure cases. Derive expected results independently
from the agreed behavior. Document how to reproduce each dataset.

**Never weaken acceptance criteria to accommodate an implementation.** Do not remove assertions,
skip failing cases, relax tolerances or replace visual baselines to make a test pass.
If an expectation appears incorrect, explain the discrepancy and obtain agreement on the requirement
before changing it. Review changes to fixtures and expected results explicitly.

## Repository boundaries

| Area | Responsibility |
| --- | --- |
| [Viewer](packages/viewer-ui/) | Implement the [GUI specification](GuiSpec.md). Keep rendering, navigation and interaction independent of the host and recording format. |
| [Interface](InterfaceSpec.md) | Define the shared data model, messages, errors and compatibility requirements. Check both ends of a change. |
| [Examples](examples/) and [demo extensions](extensions/) | Follow the [backend examples](BackendExampleSpec.md). Keep file decoding, host-specific actions and example policies outside the reusable viewer. |
| [Build scripts](scripts/) | Build and package the public viewer. Preserve documented exports, assets and license notices. |

The [Arm SDS extension](https://github.com/Open-CMSIS-Pack/vscode-cmsis-sds) owns its production
VS Code integration and SDS backend. Use the public package boundary when testing a consumer.
Keep local builds separate from release artifacts. Do not introduce a submodule or commit local paths.

## Coding conventions

- Follow the surrounding JavaScript style, indentation, module format and license headers.
- Keep browser code independent of Node.js and VS Code APIs. Release listeners, observers and
  rendering resources when a viewer closes. Keep multiple instances independent.
- Change sources and regenerate outputs through the documented scripts. Never edit installed
  dependencies or generated artifacts to mask an error.

## Mandatory verification

Use Node.js 22 and a full `npm ci` for development. Apply every relevant row.

| Change | Required checks |
| --- | --- |
| All changes | Inspect `git status --short`, `git diff` and `git diff --cached`. Review new files separately. Run `git diff --check` and `git diff --cached --check`. |
| Specifications and documentation | Check links, anchors, diagrams, reproducible inputs and consistency across affected specifications. |
| Code | Run focused Node tests, then `npm run build` and `npm test`. Cover both unit behavior and affected [integration checks](SystemSpec.md#integration-checks). |
| Interface or package exports | Run [interface acceptance tests](InterfaceSpec.md#interface-acceptance). Verify the changed contract with a consuming host and record both revisions. |
| Rendering or interaction | Run [GUI acceptance tests](GuiSpec.md#gui-acceptance) and [visual regression checks](SdsTimelineRendering.md) in the webview and offline report. Fix the dataset, viewport, display scale, theme and browser version. Save actual and difference images against reviewed baselines. |
| Performance-sensitive paths | Run affected performance tests on comparable baseline and candidate builds. Record dataset, hardware, runtime, latency and memory. Report regressions against agreed criteria. |
| Examples | Run the affected demo build with `npm run build:sds-viewer` or `npm run build:analyzer-backends`. Verify the [demo acceptance cases](BackendExampleSpec.md#demo-acceptance). |
| Dependencies or distribution | Run `npm run tpip:check` and `npm run package`. Verify the resulting archive in a clean consumer using the [package instructions](README.md#build-and-install-the-npm-package). |

## Verification report

Summarize the requirements covered and the changes made. List commands run, results and evidence.
Distinguish failures, blocked checks and skipped checks. Explain remaining limitations, untested
environments and unresolved decisions. Never report an unexecuted check as passed.
