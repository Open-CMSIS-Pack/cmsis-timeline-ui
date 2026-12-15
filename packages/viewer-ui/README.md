# CMSIS Timeline UI

Install the GUI package in your project by passing the path to a local `cmsis-timeline-ui-<version>.tgz` file to `npm install`. Build the archive locally or download and unzip the build artifact from this repository's GitHub Actions workflow. A raw `.tgz` attached to a versioned GitHub release can also be used directly as an npm dependency URL; see the [package delivery procedure](https://github.com/Open-CMSIS-Pack/cmsis-timeline-ui/blob/main/.github/README.md#package-delivery). The package's `private` flag prevents accidental registry publication and does not prevent tarball installation. [Build and install the npm package](https://github.com/Open-CMSIS-Pack/cmsis-timeline-ui/blob/main/README.md#build-and-install-the-npm-package)

Use `cmsis-timeline-ui` in a browser build or load its prebuilt JavaScript in a webview. The host supplies a viewer binding with `url`, `sourceId` and `token` from a backend that implements the CMSIS Timeline UI protocol.

```js
import ViewerUI from 'cmsis-timeline-ui';

const viewer = ViewerUI.mount(container, {
  endpoint: binding.url,
  sourceId: binding.sourceId,
  token: binding.token,
});
```

Include `cmsis-timeline-ui/assets/viewer.css` and `cmsis-timeline-ui/assets/codicons/codicon.css` in the page. Keep `codicon.ttf` beside `codicon.css` when serving static files. For a webview, resolve `cmsis-timeline-ui/assets/viewer.js` with `require.resolve` in the host or build script and load it as a browser script. It exposes the same `ViewerUI` API globally. Call `viewer.dispose()` when removing the view.

For a dedicated sidebar entry and waveform, call `viewer.addWaveform(signalId)` or pass `waveformRows: [signalId]` at mount. Other XY signals keep their selectable list. Call `viewer.removeWaveform(signalId)` to restore its previous checkbox selection. Pass `viewer.waveformRows` as `viewerOptions.waveformRows` when writing an HTML report.

Use `ViewerUI.registerView(definition)` to add a derived view. The reference desktop and report hosts also supply `registerView` as a local argument when loading a view module. Custom view authors can reference `cmsis-timeline-ui/custom-view.d.ts` for its TypeScript declarations.

The GUI offers `uiEventVersion:1` and `eventFlow:1` during registration. Echo both capabilities to enable completion acknowledgements and keep only the latest pending event of each kind per direction. Wheel and pointer input goes to the worker through the same connection as viewport requests. Pass `hostEvents:true` to receive panel state and native shell actions through the worker as well. A JavaScript backend can import `SessionEvents`, `EVENT_FLOW_VERSION`, `uiEvent` and `validEvent` from `cmsis-timeline-ui/ui-events`. Use one `SessionEvents` per connection and return the completion promise from asynchronous handlers. Cursor, viewport and other RPC traffic proceeds independently. Browser hosts that handle popup actions locally can pass `onAction(message)` at mount time. [Event contract and payloads](https://github.com/Open-CMSIS-Pack/cmsis-timeline-ui/blob/main/InterfaceSpec.md#session-ui-events)

Call `ViewerUI.GetApiVersion()` before mounting or `viewer.GetApiVersion()` on the mounted instance. Both return the number `0x0100` for GUI API 1.0. Sidebar and timeline objects inherit this read-only method from `ViewerUI.ViewerObject`. Custom graph renderers can extend `ViewerUI.TimelineRenderer`. A renderer's `draw(ctx, block, width, height, palette, lane)` receives the versioned lane that owns the canvas. Dispose the viewer before mounting another instance on the same element. [GUI object contract](https://github.com/Open-CMSIS-Pack/cmsis-timeline-ui/blob/main/GuiSpec.md#application-and-gui-classes)

For standalone HTML export, the host supplies a recording snapshot and calls the repository’s Node report writer. It embeds the viewer, the data and a browser worker in one file. The writer, report launcher and offline worker are distributed with the reference integration. [Report writer and required assets](https://github.com/Open-CMSIS-Pack/cmsis-timeline-ui/blob/main/BackendExampleSpec.md#html-report-integration)

## License and third-party notices

The package includes its Apache-2.0 license in `dist/LICENSE` and the bundled Codicons license texts and attribution in `dist/THIRD_PARTY_NOTICES.txt`. Preserve these notices when distributing the viewer assets. The [TPIP report](https://github.com/Open-CMSIS-Pack/cmsis-timeline-ui/blob/main/TPIP.md) lists the reviewed components and distribution scope. Supply both notice files alongside the assets used by the standalone HTML report writer.
