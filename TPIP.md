# TPIP Report for cmsis-timeline-ui

Repository: https://github.com/Open-CMSIS-Pack/cmsis-timeline-ui

Generated for viewer npm package 0.1.0, SDS Viewer 0.1.11, and example analyzer backends 0.1.0.
This inventory covers builds from the root package-lock.json. License texts and copyright notices are reproduced in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).

## Distributed third-party components

| Package | Version | Repository | License |
| --- | --- | --- | --- |
| @vscode/codicons | 0.0.45 | [Source](https://github.com/microsoft/vscode-codicons) | CC-BY-4.0 (font/content); MIT (code/CSS); CC-BY-3.0 (Git Logo) |
| ws | 8.18.3 | [Source](https://github.com/websockets/ws) | MIT |
| yaml | 2.9.0 | [Source](https://github.com/eemeli/yaml) | ISC |

These are the third-party components supplied in the distributions below. They have no required transitive runtime dependencies in this build. The workspace lists ws and yaml as development dependencies because they serve the examples, but their code is still distributed in the example VSIX files.

## Distribution scope

| Distribution | Third-party content | Notices |
| --- | --- | --- |
| Viewer npm archive | Codicons CSS and font | dist/THIRD_PARTY_NOTICES.txt; project license in dist/LICENSE |
| SDS Viewer VSIX | Codicons CSS/font; bundled ws and yaml JavaScript | THIRD_PARTY_NOTICES.txt; project license in LICENSE.txt |
| Example analyzer backends VSIX | Bundled ws JavaScript | THIRD_PARTY_NOTICES.txt; project license in LICENSE.txt |
| Standalone HTML export | Codicons CSS and embedded font | Embedded, expandable licenses and third-party notices section |
| Source checkout / reference backends | Dependencies installed separately with npm | Root THIRD_PARTY_NOTICES.txt for the root-lock versions |

Codicons is by Microsoft Corporation and contributors. Its upstream LICENSE includes the Git Logo attribution to Jason Long under CC-BY-3.0; preserve it along with LICENSE-CODE. Packaged CSS and font files are copied unchanged. HTML exports rewrite the CSS font URL to a data URL; the embedded font bytes are unchanged. ws and yaml sources are bundled by esbuild without source patches.

The optional ws peers bufferutil and utf-8-validate are not installed by the root lockfile and are external to the bundles. They are not supplied in these artifacts. Node.js and VS Code are host prerequisites, not included in the packages. Independently installing the example backend manifests can resolve different versions; this report must be reassessed for those installations. Third-party custom view modules or user-supplied recordings require their own provenance and notices.

## Build and packaging tools

| Package | Version | Repository | License |
| --- | --- | --- | --- |
| @vscode/vsce | 3.9.2 | [Source](https://github.com/microsoft/vsce) | MIT |
| esbuild | 0.27.7 | [Source](https://github.com/evanw/esbuild) | MIT |

These direct build tools are not shipped as tools in the viewer, VSIX or HTML. esbuild is a workspace dependency so that the viewer can be built with npm ci --omit=dev. Their transitive and platform-specific dependencies are recorded in package-lock.json; this section is not a complete inventory or approval record for the development environment.

## Maintenance

1. Install the locked dependencies with npm ci.
2. When dependencies change, review the exact installed upstream license files, copyright notices, asset exceptions and distribution scope. Update the reviewed versions and metadata in scripts/tpip.js; include any new transitive or bundled components.
3. Run npm run tpip to regenerate this report and THIRD_PARTY_NOTICES.txt. Run npm run tpip:check to check the full inventory and license texts. These commands require the full npm ci installation. Each package build checks the report and the installed components it uses; the viewer-only build continues to support npm ci --omit=dev.
4. Run npm run package, npm run package:sds-viewer and npm run package:analyzer-backends, then inspect their contents and an HTML export. Preserve the supplied notices when redistributing the viewer assets. Review any new delivery path or externally supplied module separately.

This report documents the technical inventory and attribution. Project-specific internal TPIP approvals are maintained separately and are not asserted by this report.
