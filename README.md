# CMSIS Timeline UI

CMSIS Timeline UI provides reusable UI components for viewing trace data, events, waveforms, audio and video on a shared timeline in browsers and VS Code webviews. Users can zoom, compare signals and inspect values at the cursor. The host application supplies a backend that implements the [viewer protocol](InterfaceSpec.md).

## Build and install the npm package

The `cmsis-timeline-ui` package installs from an npm `.tgz` archive. The **CI** GitHub Actions workflow stores the archive as a build artifact in this repository. Download and unzip the artifact, or build the archive at the repository root with Node.js 22 and npm.

```sh
npm ci --omit=dev
npm run package
```

The build writes the archive to `artifacts/` using the version from [the viewer manifest](packages/viewer-ui/package.json). In the consuming application, replace `<version>` with the version in the downloaded or built filename and adjust the path as needed.

```sh
npm install "./cmsis-timeline-ui-<version>.tgz"
```

For dependencies shared across repositories, use the fixed asset URL of a GitHub release that includes the raw `.tgz`. A registry such as Artifactory is optional. Maintainers can run `npm run release:prepare -- <version>` after a full `npm ci` to update the viewer and regenerate the TPIP report. See [CI and package delivery](.github/README.md#package-delivery) for the release procedure and dependency example.

The package guide shows how to mount the viewer and load its styles. [Package guide](packages/viewer-ui/README.md)

## Develop and test the examples

Install the development dependencies and run the Node.js tests from the repository root.

```sh
npm ci
npm test
```

The [standalone browser example](examples/integrations/standalone/README.md) shows how to embed two independent viewers without VS Code. Its guide includes the Chromium test commands.

Open the repository root in VS Code, choose a configuration in **Run and Debug** and press **F5**. VS Code builds the selected demo and opens an Extension Development Host.

| F5 configuration | Try it in the new window |
| --- | --- |
| **SDS Viewer** | Run **SDS Viewer: Open Gyroscope Example** from the Command Palette to explore a recording. |
| **Analyzer Backends** | A calling extension in the same host can activate `local.timeline-analyzer-backends` and query a trace or measurement. [API example](extensions/analyzer-backends/README.md) |

## Specifications

| Specification | Covers |
| --- | --- |
| [GUI](GuiSpec.md) | Embedding the viewer, interaction and rendering |
| [Interface](InterfaceSpec.md) | Backend messages, data structures and a minimal XY exchange |
| [System](SystemSpec.md) | Architecture and integration checks |
| [Backend examples](BackendExampleSpec.md) | Reference adapters, SDS Viewer and offline reports |

## License

[Apache License 2.0](LICENSE). See the [TPIP report](TPIP.md) for third-party components, versions and distribution scope, and [third-party notices](THIRD_PARTY_NOTICES.txt) for their license texts and attribution. The GUI package includes Codicons notices in `dist/THIRD_PARTY_NOTICES.txt`; the repository-root notices cover the dependencies bundled into the local demos. Standalone HTML exports include an expandable licenses and notices section.

After installing the full dependency set with `npm ci` and reviewing dependency changes, run `npm run tpip` to regenerate the report and notices. `npm run tpip:check` checks that they match the reviewed dependencies; viewer and demo builds also perform TPIP checks.
