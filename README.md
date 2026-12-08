# CMSIS Timeline UI

CMSIS Timeline UI provides reusable UI components for viewing trace data, events, waveforms, audio and video on a shared timeline in browsers and VS Code webviews. Users can zoom, compare signals and inspect values at the cursor. The host application supplies a backend that implements the [viewer protocol](InterfaceSpec.md).

## Build and install the npm package

The private `cmsis-timeline-ui` package installs from a local `.tgz` file. The **Package CMSIS Timeline UI** GitHub Actions workflow stores the archive as a build artifact in this repository. Download and unzip the artifact, or build the archive at the repository root with Node.js 22 and npm.

```sh
npm ci --omit=dev
npm run package
```

The archive is written to `artifacts/`. Install it in the consuming application, using the path to the downloaded or built file.

```sh
npm install ./cmsis-timeline-ui-0.1.0.tgz
```

The package guide shows how to mount the viewer and load its styles. [Package guide](packages/viewer-ui/README.md)

## Develop and test the examples

Install the development dependencies and run the full test suite from the repository root.

```sh
npm ci
npm test
```

| Example | Local build | Local VSIX |
| --- | --- | --- |
| SDS Viewer with recording, comparison and offline report support | `npm run build:sds-viewer` | `npm run package:sds-viewer` |
| ctrace, Trace Compass and ULINKplus adapters | `npm run build:analyzer-backends` | `npm run package:analyzer-backends` |

Both packaging commands write a VSIX to `artifacts/`. See the [backend examples](BackendExampleSpec.md) for source options, integration and verification.

## Specifications

| Specification | Covers |
| --- | --- |
| [GUI](GuiSpec.md) | Embedding the viewer, interaction and rendering |
| [Interface](InterfaceSpec.md) | Backend messages, data structures and a minimal XY exchange |
| [System](SystemSpec.md) | Architecture and integration checks |
| [Backend examples](BackendExampleSpec.md) | Reference adapters, SDS Viewer and offline reports |

## License

[Apache License 2.0](LICENSE). See the [TPIP report](TPIP.md) for third-party components, versions and distribution scope, and [third-party notices](THIRD_PARTY_NOTICES.txt) for their license texts and attribution. The GUI package includes Codicons notices in `dist/THIRD_PARTY_NOTICES.txt`; each example VSIX includes notices for its bundled dependencies at its root. Standalone HTML exports include an expandable licenses and notices section.

After installing the full dependency set with `npm ci` and reviewing dependency changes, run `npm run tpip` to regenerate the report and notices. `npm run tpip:check` checks that they match the reviewed dependencies; package builds also perform TPIP checks.
