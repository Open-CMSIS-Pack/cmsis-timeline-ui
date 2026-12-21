# TPIP Report for cmsis-timeline-ui

Repository: https://github.com/Open-CMSIS-Pack/cmsis-timeline-ui

Generated for viewer npm package 0.2.0, local SDS Viewer demo 0.1.11, and local analyzer backends demo 0.1.0.
This inventory covers builds from the root package-lock.json. License texts and copyright notices are reproduced in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).

## Third-party components

| Package | Version | Repository | License |
| --- | --- | --- | --- |
| @vscode/codicons | 0.0.45 | [Source](https://github.com/microsoft/vscode-codicons) | CC-BY-4.0 (font/content); MIT (code/CSS); CC-BY-3.0 (Git Logo) |
| ws | 8.23.2 | [Source](https://github.com/websockets/ws) | MIT |
| yaml | 2.9.1 | [Source](https://github.com/eemeli/yaml) | ISC |

These are the third-party components used by the viewer and reference demos below. They have no required transitive runtime dependencies in this build. The workspace lists ws and yaml as development dependencies because they serve the examples; their code is bundled into the local demo backends. Run the demos with F5 in a VS Code Extension Development Host.

## Distribution and use scope

| Output or use | Third-party content | Notices |
| --- | --- | --- |
| Viewer npm archive | Codicons CSS and font | dist/THIRD_PARTY_NOTICES.txt; project license in dist/LICENSE |
| Local SDS Viewer demo | Codicons CSS/font; bundled ws and yaml JavaScript | Repository-root THIRD_PARTY_NOTICES.txt and LICENSE; Codicons notices for HTML export in extensions/sds-viewer/dist/THIRD_PARTY_NOTICES.txt |
| Standalone browser example | Codicons CSS/font and bundled ws JavaScript | LICENSE and THIRD_PARTY_NOTICES.txt in the example output |
| Local analyzer backends demo | Bundled ws JavaScript | Repository-root THIRD_PARTY_NOTICES.txt and LICENSE |
| Standalone HTML export | Codicons CSS and embedded font | Embedded, expandable licenses and third-party notices section |
| Source checkout / reference backends | Dependencies installed separately with npm | Root THIRD_PARTY_NOTICES.txt for the root-lock versions |

Codicons is by Microsoft Corporation and contributors. Its upstream LICENSE includes the Git Logo attribution to Jason Long under CC-BY-3.0; preserve it along with LICENSE-CODE. Packaged CSS and font files are copied unchanged. HTML exports rewrite the CSS font URL to a data URL; the embedded font bytes are unchanged. ws and yaml sources are bundled by esbuild without source patches.

The optional ws peers bufferutil and utf-8-validate are not installed by the root lockfile and are external to the bundles. They are not supplied in these artifacts. Node.js and VS Code are host prerequisites, not included in the packages. Independently installing the example backend manifests can resolve different versions; this report must be reassessed for those installations. Third-party custom view modules or user-supplied recordings require their own provenance and notices.

## Build and test tools

| Package | Version | Repository | License |
| --- | --- | --- | --- |
| @playwright/test | 1.63.0 | [Source](https://github.com/microsoft/playwright) | Apache-2.0 |
| esbuild | 0.28.2 | [Source](https://github.com/evanw/esbuild) | MIT |

Playwright runs the standalone browser test. The browser and test runner are development tools only.

esbuild bundles the viewer and local demos. It is a workspace dependency so that the viewer can be built with npm ci --omit=dev; the generated viewer package and HTML exports do not include the build tool. Its transitive and platform-specific dependencies are recorded in package-lock.json; this section is not a complete inventory or approval record for the development environment.

## Maintenance

1. Install the locked dependencies with npm ci.
2. When dependencies change, review the exact installed upstream license files, copyright notices, asset exceptions and distribution scope. Update the reviewed versions and metadata in scripts/tpip.js; include any new transitive or bundled components.
3. Run npm run tpip to regenerate this report and THIRD_PARTY_NOTICES.txt. Run npm run tpip:check to check the full inventory and license texts. These commands require the full npm ci installation. Each viewer or demo build checks the report and the installed components it uses; the viewer-only build continues to support npm ci --omit=dev.
4. Run npm run package, npm run build:sds-viewer and npm run build:analyzer-backends, then inspect the viewer archive, demo bundles and an HTML export. Preserve the supplied notices when redistributing viewer assets or demo code. Review any new delivery path or externally supplied module separately.

This report documents the technical inventory and attribution. Project-specific internal TPIP approvals are maintained separately and are not asserted by this report.
