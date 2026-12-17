# CMSIS Timeline UI backend examples

The [SDS Viewer extension](extensions/sds-viewer/README.md), source adapters and offline reports are local development examples. CI builds the reusable GUI package and makes its tarball available as a workflow artifact. For an independent backend, use the [backend interface](InterfaceSpec.md).

## Reconstruction sequence

| Stage | Implementation and check |
| --- | --- |
| 1. Shared worker | Open one [reference controller](#reference-node-controller) and check the [one-signal adapter](#one-signal-adapter) against the public wire exchange. |
| 2. Recording reader | Implement discovery, decoding, indexing and clock mapping. See the [demo reader](examples/backends/sds-backend/stream.js). |
| 3. Desktop host | Configure the [viewer](GuiSpec.md#host-options), wire commands and serializer, persist per-view state. [Extension API](extensions/sds-viewer/README.md#desktop-extension-api) |
| 4. Other sources | Add [recording comparison](#recording-comparison) and [trace/measurement adapters](#other-source-adapters). Compare live queries with full captures where supported. |
| 5. Verification | Reopen [HTML reports](#html-report-integration) offline and run the [demo checks](#demo-acceptance) in the Extension Development Host. |

## Reference Node controller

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

### Demo acceptance

- Run the [common integration checks](SystemSpec.md#integration-checks) in the Extension Development Host, including a detached media view.
- Open staggered streams and one invalid stream. Hide a stream and verify the origin holds. Inspect co-timed and sampled blocks. Navigate across streams, Fit through an interval tag’s end and create an empty tag file.
- Compare inside a block, before the first input and at tied times. Check desktop/HTML field values, provenance and aligned/original times, including hidden inputs. Before all inputs both return null. Navigate by actual acquisition starts.
- In the offline parity check, read across a PCM gap. Decode a packed YUV444 pixel with `stride_bytes:4` and payload `8C 05 FA FA`. Desktop and offline full-frame reads must yield RGB `(202,15,96)`.
- Load the [gyroscope fixture](examples/gyroscope/generate.py) and its [custom view](examples/gyroscope/angular-speed.ts). Check detached and exported views against the [GUI acceptance cases](GuiSpec.md#lanes-layers-and-analysis).
