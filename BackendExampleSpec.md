# CMSIS Timeline UI backend examples

The SDS Viewer extension, source adapters and offline reports are local development examples. CI builds the reusable GUI package and makes its tarball available as a workflow artifact. For an independent backend, use the [backend interface](InterfaceSpec.md). The [SDS profile](GuiSpec.md#sds-viewer-profile) specifies visible behavior.

## Reconstruction sequence

| Stage | Implementation and check |
| --- | --- |
| 1. Shared worker | Open one [reference controller](#reference-node-controller) and check the [one-signal adapter](#one-signal-adapter) against the public wire exchange. |
| 2. Recording reader | Implement discovery, decoding, indexing and clock mapping. Verify [SDS bytes to pixels](#sds-bytes-to-pixels). |
| 3. Desktop host | Mount the SDS profile, wire commands and serializer, persist per-view state. [Extension API](#desktop-extension-api) |
| 4. Other sources | Add [recording comparison](#recording-comparison) and [trace/measurement adapters](#other-source-adapters). Compare live queries with full captures where supported. |
| 5. Verification | Reopen [HTML reports](#html-report-integration) offline and run the [demo checks](#demo-acceptance) in the Extension Development Host. |

## SDS Viewer desktop implementation

Target VS Code `^1.104.0`, extension ID `local.sds-viewer`. Contribute the Recordings Activity Bar view (`sdsViewer.recordings`), an Explorer open action for `.sds` and `.sdsio.yml/.yaml`, and **Open Another View** on timeline editors. Restore `sdsViewer.timeline` with a panel serializer. Commands, API and restoration share the open path.

| Bundle | Runs in | Artifacts and responsibilities |
| --- | --- | --- |
| Extension | VS Code extension host | `extension.js` handles commands, source picker, windows, persistence and report writing. |
| Desktop worker | Node worker thread | `worker.js,sds.cjs,comparison.cjs` provide loopback transport, query dispatch, decoding, reduction and media. |
| Viewer | Browser/webview | `viewer.js,media-client.js`, viewer CSS and Codicons (stylesheet and font). Include registered views. |
| Report | Standalone HTML | Same viewer, `report-browser.js,offline-worker.js`, embedded assets and capture. |

Use Node.js 22 at the repository root. Run `npm ci` to install dependencies and `npm test` to run the suite. In VS Code, select **SDS Viewer** in Run and Debug and press **F5**. The launch task builds the desktop and browser assets into `extensions/sds-viewer/dist` before opening an Extension Development Host.

The repository-root [third-party notices](THIRD_PARTY_NOTICES.txt) cover the dependencies bundled into the local demos. Preserve these notices if redistributing demo code. The [TPIP report](TPIP.md) records dependency versions and the scope of each output.

On macOS, run `node scripts/verify-demo.js sds-viewer` to check the demo in an isolated VS Code profile. [GUI package build and installation](README.md#build-and-install-the-npm-package)

### Desktop extension API

Register `sdsViewer.` commands `open,newView,compare,exportHtml,exportData,generateReport,loadCustomView,openGyroExample`.

The activated extension exports the following methods. Each panel’s `whenReady` resolves to `true` on first ready or `false` if closed first.

| Method | Caller contract |
| --- | --- |
| `openRecording(recording)` | Local recording/project path, or omit for the picker. Await a handle or `undefined` on cancellation. The handle provides `sourceKey,whenReady,getCatalogue(),inspect(streamId,time),dispose()`. `openSignal(signalId)` opens a focused view with `whenReady,getCatalogue(),dispose()`. `openMedia(streamId,time,mode)` opens an image (default) or video window. |
| `registerViewModule(id, javascript)` | Register a module for the extension session. Dispose the registration to remove it. [Custom view API](GuiSpec.md#custom-view-api) |
| `createReport({recording, output, narrative?, streamIds?, sourceReferences?})` | Write an interactive report to a local path. Explicit `streamIds` restricts the selection. Resolve to the output path, or `undefined` on cancelled source selection. [Report integration](#html-report-integration) |

The reference host uses `loadPanelState(panelId)` and `savePanelState(panelId,state)` alongside recording preferences. Mount restored panels from the static descriptor.

### Reference Node controller

Create one `BackendController({adapterPath,sourceOptions})` per open source. [Controller](examples/backends/viewer-backend/index.js) · [Source adapter methods](InterfaceSpec.md#reference-node-integration)

| Controller call | Result or lifetime |
| --- | --- |
| `await openView({groupIds?,signalIds?})` | Start the worker on demand. Return `{url,sourceId,token}`. For a media window use `{media:{parentToken,streamId,mode}}`. It can read images of its assigned stream. Closing the parent revokes linked bindings. |
| `assignTree(tokens,{groupIds,signalIds})` | Replace only the named assignments, including empty groups. |
| `await getCatalogue(token?)` | Assigned catalogue, or full source catalogue if token omitted. |
| `onViewEvent(token, (name,params) => …)` | Disposable subscription to shell actions/state. Return a promise for async processing. |
| `await sendViewEvent(token,name,params)` | Boolean acceptance for that GUI. Unknown binding rejects. |
| `call(method,params,token?,{signal}?)` | Host source RPC, e.g. full capture or table export. `closeView(token)` releases a binding. Dispose the controller after its last view. |

## One-signal adapter

Save this as a CommonJS adapter. Give the [controller](#reference-node-controller) its absolute `adapterPath` and `sourceOptions:{catalogue}` from the [minimal registration reply](InterfaceSpec.md#minimal-xy-backend-profile). Mount the binding returned by `await controller.openView()`.

```js
exports.openSource = ({ catalogue }) => ({
  catalogue: () => catalogue,
  fit: ({ streamIds }) => !streamIds || streamIds.includes('a') ? catalogue.range : null,
  cursor: ({ signalId, time }) => signalId === 'x' && time >= 0 ? { time: 0, value: 2048 } : null,
  inspect: () => null,
  viewport(trace, { t0, dt, width }) {
    const x = Math.floor((0 - t0) / dt);
    const points = x >= 0 && x < width ? [{ x, min: 2048, max: 2048, next: 2048 }] : [];
    return { points };
  },
  ranges: () => [],
});
```

## SDS recording adapter

Pass a path or `{path,projectPath?,directory?,label?,variant?,files?,waitForIndex?}` to `examples/backends/sds-backend`. Publish indexing progress per stream. With `waitForIndex:true`, await indexing before registration. Watch selected files/metadata. Retain old readers until in-flight reads finish. [Adapter](examples/backends/sds-backend/index.js) · [Reload](examples/backends/sds-backend/live.js)

### SDS recording inputs

Open `<stream>.<label>[.p].sds` with matching `<stream>.sds.yml` or `.yaml`. Projects (`*.sdsio.yml/.yaml`) declare unique `sdsio.streams[].name`. Resolve `workdir` and `metadir` relative to the project (defaults `.` and `workdir`), playback `recdir` relative to `workdir`. Group by directory, label and recording/playback variant. Offer separate sets where both variants exist, falling back to available files for other streams. Let the user resolve ambiguity. Standalone recordings use adjacent metadata.

### SDS block layout and time mapping

Each block is little-endian `u32 timeslot, u32 payloadBytes` followed by exactly that many bytes. Index empty blocks (zero samples). A nonempty payload contains one optional packed header and whole packed records. Reject truncation, unsupported layouts and partial records per stream.

| Metadata | Decode and catalogue |
| --- | --- |
| Values | Read `sds.header[]` then repeated `sds.content[]` in declaration order, little-endian without padding. Each `value` names a field unique within the stream. Types are `intN_t,uintN_t` (N = 8, 16, 32, 64), `float` (32-bit) and `double` (64-bit). `dim-x,dim-y` default to 1. Arrays are row-major. Scalar readings use `raw × scale + offset` (defaults 1, 0) and optional unit. Class values plot the raw index and display its label from `sds.classes[].values`. Retain arrays for inspection and exact raw integers for export. |
| Audio | `sds.content[0].audio` declares PCM `format,bit-depth,channels`. Generate channel field names and signal labels from `Channel 1` onward. `sds.sample-frequency` supplies Hz. One frame holds one little-endian sample per channel. Read unsigned 8-bit centered at 128 or signed 16/24/32-bit. Legacy PCM uses the scalar `value` names. |
| Image | `sds.content[0].image` defines `pixel_format,width,height` and `stride_bytes` or per-plane strides. Preserve row padding. Support RAW8/10, RGB565/888, YUYV, UYVY, YUV444, NV12/21/16/61, I420, YUV422P and YUV444P. RAW10 uses low 10 bits of little-endian u16, RGB565 uses R5:G6:B5 and packed YUV444 uses the low three nibbles of little-endian u16 in Y,U,V order. Decode YUV using limited-range BT.601. Media layouts have no separate value header. |
| Mapping | Use stream name as stream ID/label. Scalar header/content fields and PCM channels each get one XY signal. Array fields omit `signalId`. Images get one Filmstrip signal. SDS signal IDs are JSON-serialized `[streamId,section,fieldName]` (image: `[streamId,"image","frame"]`). Give each ready stream its own range scope with `blockTimeSlots:true`. Publish readiness/errors independently, plus description, metadata, counts and units. |

| Source time | Conversion in the SDS worker |
| --- | --- |
| Block ticks | `tick-frequency` defaults to 1000 Hz. Extend a backward u32 jump greater than half the range by one wrap epoch. For a smaller backward jump compensate the difference to keep time monotonic and mark subsequent time unreliable. Preserve original ticks. |
| Recording set | For each tick frequency, unwrap first ticks relative to the first stream at that rate using the signed 32-bit difference. Convert to ns by `ticks × 1e9 / tickFrequency` and subtract the earliest first-block time across the set, including hidden streams. Independent clock origins require an owner-supplied anchor. |
| Records | For `n>0` samples with frequency `f`, `period=min(1e9/f, (nextBlockTime−blockTime)/n)` in ns (next time defaults to infinity). Sample `i` is at `blockTime+i×period`. Use `sample-frequency` or legacy `frequency`. Without a rate, collections share the block time. Use declared explicit timestamps when available. Application-specific timestamp fields require an owner-supplied unit/origin mapping. |

[SDS block layout implementation](examples/backends/sds-backend/layout.js) · [SDS reader](examples/backends/sds-backend/stream.js)

### SDS vector view

The SDS adapter accepts `vector-3d: {fields: [Gyro X, Gyro Y, Gyro Z], label: 3D angular velocity}` on a project stream in `sdsio.streams[]`. Resolve the three distinct scalar fields with matching units in the declared axis order. Publish their signal IDs as `stream.vector3D.inputs`. Omit the view when the project has no declaration. Report invalid declarations as catalogue diagnostics. Preserve valid declarations in captures. [Gyroscope project](examples/gyroscope/gyroscope.sdsio.yml) · [Catalogue fields](InterfaceSpec.md#source-catalogue-and-view-configuration)

### SDS time-slot boxes

Every ready stream advertises `blockTimeSlots:true` on its range scope, including empty streams. Declare `infoLane` on the scope while the stream has at least one indexed block. Use the stable row ID `timeslots:<scopeId>`, label **Info** and `rangeTypes:[23]`. A block with zero payload bytes qualifies as a point slot. Publish a catalogue update when the first block is indexed or the stream becomes empty again. [Catalogue declaration](InterfaceSpec.md#source-catalogue-and-view-configuration)

When time slots are enabled, emit `0x17` for blocks that intersect the visible interval `[start,end)` in a requested scope. Use the snapshot's data revision, including for requests with an empty trace list. End at `start + recordCount × effectivePeriod`, capped at the next anchor. Images use indexed duration. Zero duration is a point. Leave gaps unboxed. Floor start, ceil exclusive end, clip to raster, deduplicate identical records per scope and preserve touching boxes. SDSIO playback steps form a separate sequence. [SDS time-slot lanes](GuiSpec.md#sds-time-slot-display)

Advertise `timeSlot` and resolve hits (`at`) and strict steps (`previous`, `next`) against the indexed blocks of the requested scope. Return exact `{time,end}` in recording time, including for a block narrower than one display column. For coincident starts, return the last block at that time. [Time-slot lookup](InterfaceSpec.md#time-slot-lookup)

For offline replay carry each eligible scope’s `blockTimeSlots:true` and any InfoLane declaration in the capture catalogue. Resolve the same queries from `stream.blocks[]` or comparison `stream.timeSlotsByScope[scopeId]` on the aligned clock. Set `end` to `time` for point slots.

### SDS speech prompts

For an indexed project PCM stream, read the optional UTF-8 `sessions.tsv` beside its recording. Match exactly one row by the recording basename in column `sds`. Read `voice`, the whitespace-separated words in `prompt_order` and the pause duration `silence_ms` by column name. For each word, read the frame count from `<metadir>/tts-model-vocab/<voice>/<word>/<voice>_nohash_0.wav`. Resolve each clip inside the vocabulary directory and require its PCM format, channel count and sample rate to match the stream.

Place a pause of `silence_ms × sampleRate / 1000` whole frames before the first word and after each clip. Convert each clip's first and exclusive end frame to the recording clock as `stream.start + frame × 1e9 / sampleRate` ns. In the speech example's `AudioIn.1.sds`, the 500 ms lead-in and the 12,494-frame `zero` clip at 16 kHz give the word interval `[0.500000,1.280875)` s. `ModelOut` carries the separate timestamped classification results.

Require the computed session length to match contiguous, reliable SDS blocks, allowing zero padding shorter than the last block. If the manifest, clips or recording fail these checks, omit the word signal and keep the audio and its time-slot boxes available. [Speech prompt reader](examples/backends/sds-backend/speech-prompts.js)

Publish one **Spoken words** signal with the JSON-serialized ID `[streamId,"info","speech-prompts"]`, graph type `Slices` (handle 3) and `infoOnly:true`. Bind it to the audio scope through `infoLane.signalIds` so a group or audio-channel assignment includes it in the same **Info** row. Preserve its `{kind:"interval",time,end,display}` samples in a full capture. `display` contains the original prompt word. [InfoLane](GuiSpec.md#infolane)

### SDS inspection

Inspect the last block at or before the cursor, including empty blocks, or return `null` before the first. Return requested header, all records or image, metadata and extent. Plot header fields once per block, content per record. Full-frame reads return the original image at the selected time. Cursor lookup searches observations.

### SDS tag files

For label `demo` find `demo.sds-tag.yml` (recording) and `<stream>.demo.sds-tag.yml` (stream) in the set directory or beside data files. For a new scope create `sds-tag: {tags: []}`. Preserve existing files, watch edits and republish catalogue/data. Publish validation errors in catalogue diagnostics. [Tag display](GuiSpec.md#data-tags)

```yaml
sds-tag:
  tags:
    - timeslot: 110
      value: trigger
    - timeslot: 125
      end-timeslot: 140
      value: [gate, open]
```

`timeslot` and optional `end-timeslot` are u32 ticks. Omit the end for a point. For an interval the converted end must follow the start. `value` accepts a number, boolean, string or nonempty list of distinct such values. Join lists with a comma followed by a space. Optional `class` references declared labels and constrains the values. Use the stream’s tick clock for stream tags. A nonempty recording-wide file currently requires a common tick frequency across contributing streams with data.

For `A.demo.sds-tag.yml`, tick 100 at wall-clock zero, 1000 Hz, `T0=0`, `Δt=1 ms`, `W=40` gives `(x,x2,text) = (10,10,"trigger"), (25,40,"gate, open")`. Both carry `scope:"stream", streamId:"A"`. Return `{x1:25,x2:40,what:16}` separately. [Expected drawing](GuiSpec.md#data-tags)

### SDS backend integration

Index each recording once. Store offset, size, raw tick, mapped time and record count per block for viewport, media, inspection, Fit and export. Publish per-stream readiness/errors.

Cache decoded PCM pages per stream and snapshot, bounded to 4 MiB of sample/extrema arrays and 4,096 entries. Store min/max per complete group of 32 frames per channel. When a group fits in one raster column, reduce its min, max and last frame directly. Reduce split groups sample by sample. Cold and cached paths must produce identical XY bytes.

For XY reduction, order timestamp ties by file order. For a constant `v` in Auto, pad each side by `max(10⁻¹², 0.01 × abs(v))`. Transition Snap breaks equal-distance ties toward the earlier transition. Session Fit uses selected streams and applicable tags. [Common reduction](InterfaceSpec.md#reduction-and-coordinates) · [Selection queries](InterfaceSpec.md#source-queries)

**Tag files.** The editable profile’s `addTag` action sends `addTagFile` with `{streams:[{id,label}]}` via worker to host. Return `addTagFile` via worker with `{}` (recording) or `{streamId}`. The GUI calls the same-named RPC with that scope, gets `{file,path}` and receives a catalogue update. The host may handle the action directly. [Event delivery](InterfaceSpec.md#session-ui-events)

**Full export.** Preserve the metadata text in `stream.sdsMetadata`, optional project `stream.sdsView`, and original block `timeslot,size`. Preserve value/image payload bytes in `block.sdsPayloadBase64`. Audio carries its original PCM in WAV. Map streams, samples, tags and quality into the [portable capture](InterfaceSpec.md#create-and-reopen-an-interactive-html-report).

### Project state and lifecycle

| Storage | Contents |
| --- | --- |
| Project `*.sdsio.yml` | Under `sdsio.streams[]`, set `display: hide` for hidden streams and list hidden fields in `hide-values`. Remove overrides when selected. Both default to selected. Merge only the changed field. Keep `*.sds.yml` source metadata read-only. |
| `<project>.sdsio.yml.view.json` or `<recording>.sds.view.json` | Top-level `{"version":1,"views":{}}`. Recording keys are JSON-serialized `[projectOrRecordingPath, recordingDirectory, label, variant]`, with paths relative to the companion using `/`. Recording and playback variants are independent. Comparison keys start with `"comparison"` followed by ordered tuples of recording key array, signal ID and synchronization time. Store beside the first source. |
| View entry | Use [presentation state](InterfaceSpec.md#presentation-state) for time, cursor, scroll, focus, presentations and layers. Omit `focus.lane` unless a specific lane has focus. Standalone and comparison entries also store `streams,signals` visibility maps. |
| Open panel / HTML | VS Code serializes a static panel ID, source and optional focused presentation at bootstrap. Restore the latest state for that panel ID, accepting legacy serialized state. Fresh panels use the recording’s saved view. Each open panel and separate signal window owns its state. HTML embeds its initial state. |

<a id="saving-project-state"></a>

Update memory on input. Coalesce writes after 200 ms idle. Reopen from pending state and flush on close/deactivation. Under lock, reread, merge the changed field or view entry and replace the file atomically, preserving other windows’ choices. Passive opens and playback ticks never write defaults.

## Recording comparison

Configure `examples/backends/viewer-comparison` with `{sources:[{adapterPath,sourceOptions,signalId,anchor?,displayName?},…],label?}`. Open at least two sources, await indexing and select one scalar per input. Match value and wall-clock units. The adapter recognizes XY handle 1. Default each anchor to recording start. Convert requests to source time and results to binding time. Advertise `sharedYScale:true` and distinct signal IDs even for repeated inputs. [Adapter](examples/backends/viewer-comparison/index.js) · [Layout](GuiSpec.md#recording-comparison)

Remap each input’s `blockTimeSlots` flag and optional InfoLane declaration independently. Give each lane a stable row ID and append the input display name, e.g. **Info · baseline**. For a `timeSlot` query, translate the scope ID and times to the input, then subtract its anchor from both returned boundaries. Report `unsupportedFormat` for an input that supplies only rasterized slots. Remap bound `infoOnly` Slices signals per input, including repeated sources. Preserve both ends of their intervals on the comparison clock in the live view and the full capture. Use the scalar inputs for shared Y limits and inspection.

### Comparison inspection result

Set `inspectionMode:"latestPerSignal"` in catalogue and capture. At marker `t`, take each input’s last observation with aligned `time = sourceTime − sourceAnchor ≤ t`, including hidden inputs and ties in source order. Use the displayed filtered series for filtered ULINKplus inputs. Block navigation still visits each actual acquisition/block start.

Return `null` before all inputs. Otherwise return `{streamId,time,end,size:null,header,records:[],sourceSamples}`. Both times equal the newest selected aligned time. Key `header` by unique `fieldName` using `display ?? value ?? ''`. An input without an observation has an empty field and no sample. In configured order, include each available reading and its `comparisonSignalId,sourceId,sourceStreamId,sourceSignalId,sourceAnchor,sourceTime,time`. Preserve exact `rawValue` and formatted `display`, each defaulting to `value`. Comparison IDs distinguish repeated assignments.

**Full comparison capture.** Preserve aligned/acquired samples and each input’s `sourceId,sourceStreamId,sourceSignalId,sourceAnchor`. If a transform affects cursor readings, embed `inspectionSamples` in sample format, including an empty series. Inspect this series when present, otherwise `samples`. Infer legacy comparison mode only if every input has a sample array and all four provenance fields. Publish aligned `timeSlotsByScope[scopeId]` for input scopes with original block ticks when available. Align applicable source tags by the input anchor, retain their source provenance and publish a shared tag lane in the report. Include a tag scope once per source, stream scope and alignment when the same input is used repeatedly. [Portable capture](InterfaceSpec.md#create-and-reopen-an-interactive-html-report)

## Other source adapters

The trace and measurement adapters live in `examples/backends/analyzer-backends`. Select **Analyzer Backends** in Run and Debug and press **F5**. The extension ID is `local.timeline-analyzer-backends`. Its `createController(sourceOptions)` API returns a controller for the requested source. The host opens viewer bindings on the controller and calls `dispose()` after its last view closes. Select the adapter with `sourceOptions.kind`.

| Adapter and options | Source mapping |
| --- | --- |
| `ctrace-csv` with `path,clockHz` | Read the eight CSV columns `cycles,stream,type,index,value,pc,address,note`, including quoted fields, UTF-8 BOM and the fourth-column alias `source`. Subtract the origin in integral cycles before converting to ns. Retain signed 64-bit cycles and original rows. Export timed events plus optional `untimedRecords:[{streamId,record}]`. |
| `ctrace-live` with `host,port,clockHz` | Subscribe to the owner’s `ctrace.events.v1` decoded TCP endpoint (default loopback port 4555). Wait for each subscription acknowledgement, reconnect without replay and mark the first new observation time-unreliable. Retain input during Freeze. Optional `maxLiveRecords` bounds retained history. |
| `tsp` with `url,experimentId?` | Query an indexed Eclipse Trace Compass experiment. Map TREE_TIME_XY, TIME_GRAPH and timestamped TABLE outputs to viewer signals. Preserve integral epoch ns until origin subtraction, paginate rows and mark provider-sampled precision. A slice instant occupies one column. Retain the last item per start column. Sampled-only data cannot fulfill `exportCapture`. |
| `ulinkplus` with `samples` or `path` | Accept ordered ns timestamps, calibrated current (A), optional voltage (V) and core clock (Hz). The owner supplies acquisition and may append batches. Offer 160/80/40/20/5 kHz filters, marker zero and instrument range checks. Freeze pins the sample count and recalculates with time-weighted integration. Return `{filterHz}` or `{zero}` for filter or calibration changes. Report charge in coulombs. Export original and zero-corrected readings. |

Source-defined state statistics can model exceptions with Active or RTX5 with Inactive, Ready, Running (default), Blocked and Not-running. Publish the supported states in the catalogue. [Adapter configuration and operations](examples/backends/analyzer-backends/README.md)

## HTML report integration

Call `writeHtml(destination,assetsDirectory,capture,options?)`. Pass export event state as `options.state`. Optional `modules` (browser JS strings), `narrative,sourceReferences,viewerOptions` configure the report. Embed `viewer.js,viewer.css,codicons/codicon.css,codicons/codicon.ttf,offline-worker.js,report-browser.js`. The assets directory must also contain `LICENSE` and `THIRD_PARTY_NOTICES.txt`; the writer embeds their escaped text in an expandable licenses and notices section and fails if either is missing. The UI package supplies GUI assets and these notice files. The integration supplies writer, launcher and worker. `npm run build:sds-viewer` assembles the report assets in `extensions/sds-viewer/dist`. External hosts can pass a capture directly.

To reproduce dedicated rows, pass the signal IDs in the export event state or `options.viewerOptions.waveformRows`. The launcher mounts the embedded viewer with these IDs and carries the current layout into HTML re-exports. [GUI layout API](GuiSpec.md#dedicated-waveform-rows)

Node ES module, run at the repository root.

```js
import reports from './examples/integrations/viewer-report/index.js';
const stream = { id: 's', label: 'Sensor', kind: 'values', start: 0, end: 10, blockCount: 2 };
const signal = { id: 'x', streamId: 's', fieldName: 'X', label: 'X', unit: 'V', graphType: 1 };
const samples = [{ time: 0, value: 3 }, { time: 10, value: 9 }];
const capture = {
  label: 'Example', unit: 'ms', start: 0, end: 10,
  catalogue: { sourceId: 'example', unit: 'ms', streams: [stream], signals: [signal],
    graphTypes: [{ handle: 1, name: 'XyGraph', version: '1.0' }] },
  streams: [{ ...stream, signals: [{ ...signal, samples }],
    blocks: samples.map(({ time, value }) => ({ time, records: [{ X: value }] })) }],
};
await reports.writeHtml('example.html', 'extensions/sds-viewer/dist', capture, {
  viewerOptions: { title: 'Sensor' },
});
```

Deserialize the capture into a queryable snapshot. [Start the offline transport and restore the view](InterfaceSpec.md#create-and-reopen-an-interactive-html-report). For slices, give instants one column and keep the last item per start column. [Writer](examples/integrations/viewer-report/index.js) · [Launcher](examples/integrations/viewer-report/browser.js) · [Worker](examples/integrations/viewer-report/offline-worker.js)

**Tables and evidence.** Exclude `infoOnly` annotations from measurement tables and numerical evidence. For GUI CSV/TSV exports, merge the selected signals within inclusive source bounds in time order, preserving input order on ties. Emit CRLF-separated columns `Wall clock (<unit>), Stream, Signal, Value, Unit`. Append `Timeslot` when any selected observation includes its original block tick. Leave the cell empty for observations without a tick. Quote fields containing the separator, quotes or newlines and double quotes. For narrative reports number measured signals with finite samples in capture order (`E1…`), retaining count, first minimum/maximum values and times. Number supplied source excerpts in input order (`S1…`, file and one-based line). Link cited IDs to their measurements/excerpts.

## Portability of the reference implementation

These are observed limits of the shipped implementation. Use the [interface acceptance cases](InterfaceSpec.md#interface-acceptance) as the expected behavior for other integrations.

| Area | Current behavior and consequence |
| --- | --- |
| Tag actions | Shared validators, host relay and RPC dispatcher contain `addTagFile`. The toolbar entry follows the source capability, host toolbar options and `readOnly`. A new host-to-GUI action requires extending the shared schema and relay. [Schema](packages/viewer-ui/ui-events.js) · [Relay](examples/backends/viewer-backend/worker.js) |
| Tag identity | The GUI skips a tree node named `$tags`. The snapshot reader uses that stream ID for recording-wide tag ranges. An ordinary group with this ID may disappear, and another tag ID misses this handling. Generic integrations need catalogue-based group and scope identity. [Tree](packages/viewer-ui/viewer.js) · [Reader](examples/backends/viewer-backend/recording.js) |
| Group assignment | Selecting a group by ID from `streams,signals` loses its signals. The selector collects descendants only from `tree`. An explicit tree or signal assignment works. [Selector](examples/backends/viewer-backend/protocol.js) |
| Offline scalar data | With bounds and samples but no `blockCount`, non-audio cursor lookup succeeds while Fit can return `null`. A registered XY handle 23 yields `unsupportedFormat` on viewport reads. The contract makes the count optional and resolves formats by registration. [Snapshot Fit](examples/backends/viewer-backend/recording.js) · [Offline encoder](examples/integrations/viewer-report/offline-worker.js) |
| HTML integration | The writer and launcher use generic viewer defaults. The SDS host passes its display options explicitly. The video launcher also reads capture blocks directly. Native formats need an offline reader/encoder and browser decoder. The module hook supports derived sample views. [Writer](examples/integrations/viewer-report/index.js) · [Launcher](examples/integrations/viewer-report/browser.js) |

## Verification

### SDS bytes to pixels

Use `Probe.sds.yml` and `Probe.demo.sds` in one directory. The hex dump contains two consecutive storage blocks.

```yaml
sds:
  name: Probe
  tick-frequency: 1000
  sample-frequency: 1000
  content: [{value: level, type: uint16_t}]
```

```hex
0A 00 00 00 02 00 00 00 03 00
0E 00 00 00 02 00 00 00 09 00
```

Expect `level=3` at 0 ms and `level=9` at 4 ms. Use `t0=0 ns`, `dt=1000000 ns`, `width=5`, fixed limits `[0,15]`, lane height 30 CSS px. The XY payload after the 64-byte header is `01 00 33 83 05 00 99 89`. With overlays off, Steps paints row 19 in columns 0–3 and rows 13–19 in column 4. Discrete paints only `(0,19)` and `(4,13)`. At 3 ms, cursor lookup returns the observation at 0 ms with value 3. Inspect selects tick 10, payload size 2. Export from a zoomed view and repeat both queries offline.

#### Signal ends and time slots

With 1 ms per column, use audio samples at 0, 1 and 6 ms. Blocks cover `[0,2)` and `[6,7)` ms. At 6 ms place an empty block before the sampled block. Add two empty blocks at 9 ms. Enable **Time-slot boxes**.

| Viewport | Expected |
| --- | --- |
| `[0,10)` | XY ends at column 6. Return `(0,2,0x17)`, `(6,6,0x17)`, `(6,7,0x17)` and one `(9,9,0x17)` for the InfoLane. A `timeSlot` query at 6 ms returns `{time:6000000,end:7000000}`. |
| `[3,6)` | A left carry plus `0xC040` holds across all three columns. |
| `[7,11)` | Empty XY and a point slot at column 2. Cursor lookup at 10 ms still returns the 6 ms observation. |
| `[7,11)`, scope only | A request with `traces:[]` returns the same point slot for the InfoLane on desktop and offline. |
| Pan/zoom while pending | Keep the final vertical. Bound a confirmed hold by the reprojected original raster edge. Reversing a pan restores cached data until its replacement is ready. |

For a 1 kHz audio stream starting at 5 ms, use two two-frame prompt clips, `one` and `two`, with a 2 ms pause before, between and after them. The shared Info row must show `one` over `[7,9)` ms and `two` over `[11,13)` ms. Query the gap and repeat after HTML export. Both workers must return time slots for the recorded audio and no word in the gap. [SDS integration test](examples/backends/sds-backend/test/recording.test.js)

### Demo acceptance

- Run the [common integration checks](SystemSpec.md#integration-checks) in the Extension Development Host, including a detached media view.
- Open staggered streams and one invalid stream. Hide a stream and verify the origin holds. Inspect co-timed and sampled blocks. Navigate across streams, Fit through an interval tag’s end and create an empty tag file.
- Compare inside a block, before the first input and at tied times. Check desktop/HTML field values, provenance and aligned/original times, including hidden inputs. Before all inputs both return null. Navigate by actual acquisition starts.
- In the offline parity check, read across a PCM gap. Decode a packed YUV444 pixel with `stride_bytes:4` and payload `8C 05 FA FA`. Desktop and offline full-frame reads must yield RGB `(202,15,96)`.
- Load the [gyroscope fixture](examples/gyroscope/generate.py) and its [custom view](examples/gyroscope/angular-speed.ts). Check detached and exported views against the [GUI acceptance cases](GuiSpec.md#lanes-layers-and-analysis).
