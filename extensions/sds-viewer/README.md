# SDS Viewer

SDS Viewer is a VS Code example of embedding CMSIS Timeline UI. Open an SDS recording or project to view synchronized signals, images, audio and tags. Use **SDS Viewer: Open Gyroscope Example** in the Command Palette to explore the bundled recording. Use **SDS Viewer: Export Interactive HTML** to share a recording as a self-contained report.

Use Node.js 22 at the repository root. Run `npm ci` to install dependencies and `npm test` to run the suite. In VS Code, select **SDS Viewer** in Run and Debug and press **F5**. The launch task builds the desktop and browser assets into `extensions/sds-viewer/dist` before opening an Extension Development Host.

To inspect the audio zoom preview, open a recording, wait for the waveform, then choose **Pause Viewport Updates** beside **Zoom to Fit**. Zoom in on the waveform. The **Zoom preview** label marks the enlarged cached data. Choose **Resume Viewport Updates** to load the detail for the current time window.

## Desktop implementation

Target VS Code `^1.104.0`, extension ID `local.sds-viewer`. Contribute the Recordings Activity Bar view (`sdsViewer.recordings`), an Explorer open action for `.sds` and `.sdsio.yml/.yaml`, and **Open Another View** on timeline editors. Restore `sdsViewer.timeline` with a panel serializer. Commands, API and restoration share the open path.

| Bundle | Runs in | Artifacts and responsibilities |
| --- | --- | --- |
| Extension | VS Code extension host | `extension.js` handles commands, source picker, windows, persistence and report writing. |
| Desktop worker | Node worker thread | `worker.js,sds.cjs,comparison.cjs` provide loopback transport, query dispatch, decoding, reduction and media. |
| Viewer | Browser/webview | `viewer.js,media-client.js`, viewer CSS and Codicons (stylesheet and font). Include registered views. |
| Report | Standalone HTML | Same viewer, `report-browser.js,offline-worker.js`, embedded assets and capture. |

The repository-root [third-party notices](../../THIRD_PARTY_NOTICES.txt) cover the dependencies bundled into the local demos. Preserve these notices if redistributing demo code. The [TPIP report](../../TPIP.md) records dependency versions and the scope of each output.

On macOS, run `node scripts/verify-demo.js sds-viewer` to check the demo in an isolated VS Code profile. [GUI package build and installation](../../README.md#build-and-install-the-npm-package)

### Desktop extension API

Register `sdsViewer.` commands `open,newView,compare,exportHtml,exportData,generateReport,loadCustomView,openGyroExample`.

The activated extension exports the following methods. Each panel’s `whenReady` resolves to `true` on first ready or `false` if closed first.

| Method | Caller contract |
| --- | --- |
| `openRecording(recording)` | Local recording/project path, or omit for the picker. Await a handle or `undefined` on cancellation. The handle provides `sourceKey,whenReady,getCatalogue(),inspect(streamId,time),dispose()`. `openSignal(signalId)` opens a focused view with `whenReady,getCatalogue(),dispose()`. `openMedia(streamId,time,mode)` opens an image (default) or video window. |
| `registerViewModule(id, javascript)` | Register a module for the extension session. Dispose the registration to remove it. [Custom view API](../../GuiSpec.md#custom-view-api) |
| `createReport({recording, output, narrative?, streamIds?, sourceReferences?})` | Write an interactive report to a local path. Explicit `streamIds` restricts the selection. Resolve to the output path, or `undefined` on cancelled source selection. [Report integration](../../BackendExampleSpec.md#html-report-integration) |

The reference host uses `loadPanelState(panelId)` and `savePanelState(panelId,state)` alongside recording preferences. Mount restored panels from the static descriptor.
