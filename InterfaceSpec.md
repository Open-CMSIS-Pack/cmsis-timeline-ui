# CMSIS Timeline UI interface specification

Implement the [wire protocol](#minimal-xy-backend-profile) in any language, or plug a [source adapter](#reference-node-integration) into the shared Node worker. For browser mounting and renderer callbacks, see the [GUI API](GuiSpec.md#host-and-viewer-api).

[Catalogue](#source-catalogue-and-view-configuration) · [RPCs](#rpc-parameters-and-results) · [Events](#session-ui-events) · [Viewport and binary data](#viewport-protocol) · [Full capture for HTML](#create-and-reopen-an-interactive-html-report)

## Viewer creation and backend binding

The host opens a binding `{url,sourceId,token}` for a source and tree assignment. Only the owner and adapter handle source configuration and credentials. The GUI registers with opaque IDs, uses the assigned catalogue and addresses signals without interpreting IDs. Local presentation settings belong to the host.

### Minimal XY backend profile

Implement registration, the three [base RPCs](#rpc-parameters-and-results), auto/fixed XY, per-target results/errors and viewport cancellation. One values stream and signal suffice. Use revision 1 for a static source, null extent when empty, and no range blocks when `rangeScopeIds:[]`.

One sample `(0 ns, 2048)` in `[0,1)`. The host mounts with source `s` and token `t`. First the GUI registers.

```json
{"type":"register","version":"1.0","sourceId":"s","token":"t"}
```

The worker assigns session `1` and returns its catalogue.

```json
{
  "type":"registered", "version":"1.0", "sessionId":1, "sourceId":"s",
  "catalogueRevision":1, "dataRevision":1,
  "catalogue":{
    "sourceId":"s", "range":{"start":0,"end":1},
    "streams":[{"id":"a","label":"A","kind":"values"}],
    "signals":[{"id":"x","streamId":"a","label":"X","graphType":1}],
    "graphTypes":[{"handle":1,"name":"XyGraph","version":"1.0"}]
  }
}
```

The GUI requests one column with fixed limits `[0,4095]`.

```json
{
  "type":"viewport", "version":"1.0", "sourceId":"s", "sessionId":1,
  "requestId":1, "viewportRevision":2, "start":0, "end":1, "t0":0, "dt":1, "width":1,
  "traces":[{"traceId":1,"signalId":"x","graphType":1,"height":48,
             "scale":{"mode":"fixed","min":0,"max":4095}}],
  "rangeScopeIds":[], "includeTimeSlots":false
}
```

The backend returns one 68-byte binary WebSocket message. The last four bytes encode `X(0) Y(2048)`. The GUI draws a point in column `0`. [XyGraph encoding](#xygraph-binary-format)

```hex
44 00 00 00 40 00 01 00 01 00 01 00 01 00 00 00
01 00 00 00 01 00 00 00 02 00 00 00 01 00 00 00
00 00 00 00 00 00 00 00 00 00 00 00 00 00 F0 3F
00 00 00 00 00 00 00 00 00 00 00 00 00 FE AF 40
01 00 00 88
```

Inspection and cursor calls may interleave with the viewport. Each line is one text frame. Fit returns `{start:0,end:1}`.

```jsonl
{"type":"call","version":"1.0","sessionId":1,"requestId":2,"method":"inspect","params":{"streamId":"a","time":0}}
{"type":"result","sessionId":1,"requestId":2,"result":null}
{"type":"call","version":"1.0","sessionId":1,"requestId":3,"method":"cursor","params":{"signalId":"x","time":0}}
{"type":"result","sessionId":1,"requestId":3,"result":{"time":0,"value":2048}}
```

A runnable [source adapter](BackendExampleSpec.md#one-signal-adapter) produces these frames with the shared controller.

## Protocol reference

### WebSocket endpoint allocation

Allocate bindings before mount. Desktop views may share a loopback WebSocket endpoint, e.g. `ws://127.0.0.1:<OS-assigned port>/viewer`. Bind each token to its source and assignment, one session per connection. Isolate windows and media bindings.

### Desktop binding and control messages

Send one case-sensitive UTF-8 JSON object per text message. Dispatch on `type`. Where listed, use `version:"1.0"`. Accept compatible optional fields. Source, stream and signal IDs and tokens are opaque nonempty strings. Session, request and revision IDs are positive u32. Times use the binding unit.

| `type` | Direction | Fields and handling |
| --- | --- | --- |
| `register` | GUI → backend | First message. Send `version`, `token` and the bound `sourceId`. Accept an omitted `sourceId` when the token identifies the binding. Close on an invalid token or unsupported protocol version. Reconnecting a live binding allocates a new `sessionId` and retires the old session. |
| `registered` | Backend → GUI | `version`, `sessionId`, `sourceId`, `catalogue`, `catalogueRevision`, `dataRevision`. The source ID identifies the binding and matches `catalogue.sourceId`. |
| `uiEvent` | Both | `version,sessionId,name,params` after [event negotiation](#session-ui-events). |
| `eventAck` | Both | `version,sessionId,deliveryId` after [negotiated event completion](#event-delivery-under-load). |
| `catalogue` | Backend → GUI | Same fields as `registered`, with the existing session ID. Replace the full assigned catalogue. Increase `catalogueRevision` for each replacement. A catalogue change alone may retain `dataRevision`. |
| `data` | Backend → GUI | `sessionId`, `dataRevision`, optional `range:{start,end}`. Invalidate the previous snapshot and refresh the viewport. An omitted range retains the current extent. Use a catalogue update to clear the extent. |
| `call` | GUI → backend | `version`, `sessionId`, `requestId`, `method` string and `params` object. Use `{}` for no parameters. |
| `result` | Backend → GUI | `sessionId`, `requestId`, `result`. Match the active call. Use `result:null` for an unavailable lookup or an acknowledgement without data. |
| `error` | Backend → GUI | For a failed call send `sessionId,requestId,code,message`. Preserve `code,message` on rejection in desktop and report. Codes are `invalidRequest,unknownTarget,unsupportedFormat,readFailed`. A session diagnostic needs only `message` and optional `sessionId`. |
| `playback` | Backend → GUI | `sessionId`, finite `time`, positive `rate`, boolean `playing` and `streamId` when a stream is selected. Send the immediate state with the same values as the corresponding call result, followed by updates from the clock. |

Only apply control replies to active matching calls. Static sources may keep one data revision.

<a id="source-queries"></a><a id="common-operations"></a><a id="cursor-value-lookup"></a><a id="transition-lookup"></a><a id="time-based-inspection-and-block-navigation"></a>

#### RPC parameters and results

Every XY backend implements `fit,cursor,inspect`, even with empty capabilities. Inspection may return `null`. Other methods depend on stream type, capabilities and controls (including shortcuts). An unavailable lookup returns `null`. An unsupported method fails with `unsupportedFormat`.

| Method | `params` | `result` |
| --- | --- | --- |
| `fit` | Optional `streamIds` | `{start,end}` or `null` if empty. Without a selection, include the full assigned extent and hidden streams. With displayed stream IDs, take their union plus applicable tags through interval ends. |
| `exportCapture` | `{}` for full capture. Optional programmatic `streamIds`. Tables use `measurementsOnly:true,streamIds,signalIds` and optional inclusive `start,end`. | [Portable capture schema](#create-and-reopen-an-interactive-html-report) |
| `exportCsv` (optional) | `signalIds?,start?,end?,separator?`, default comma. | Source-specific delimited text. For GUI table exports the host reads selected measurements through `exportCapture`. |
| `cursor` | `signalId,time` | Latest observation at or before `time` anywhere in the source, or `null` before the first. Return observation `{time,value}` with numeric XY value and optional `display,unit,timeslot` and signed int64 `cycles` as a decimal string. `timeslot` is the original block tick of that observation when available. |
| `inspect` | `streamId,time`, optional `includeImage` (default true), `previewSize:{width,height}` in positive CSS px. | Inspect this stream at the shared time. Return `null` or `{streamId,time,end?,size?,blockCount?,timeslot?,header?,records?,image?}`. `size` is a nonnegative byte count (null/omitted if unknown), `blockCount` a nonnegative integer, `timeslot` a number or decimal string. Key header/records by field name. Inline content uses the first record. Image is `{src,width,height,time?}`. Omit bytes for `includeImage:false`. Allow provider-specific fields. |
| `transition` | `signalId,time,mode` | `{time}` or `null`. Search beyond the viewport. `snap` chooses the closest transition of the mouse target signal (adapter-defined tie order). `previous`/`next` use the selected signal and return a strictly earlier/later transition. The GUI resolves the mouse target and applies hysteresis. [Cursor rules](GuiSpec.md#cursor-readout) |
| `timeSlot` (optional) | `scopeId,time,mode`, optional `start,end` for `at`. | Original slot bounds `{time,end}` in binding time, or `null` when the scope has no matching slot. [Time-slot lookup](#time-slot-lookup) |
| `navigate` | `streamIds,time,mode` | `{time}` of the nearest strictly `previous`/`next` observation-group start across the displayed streams, or `null`. Coincident starts give one destination. |
| `media` | `streamId,time,action` (image or audio). Audio `end` defaults to stream end. | Image: `null` or `{src,width,height}`. PCM: `null` or `{src,start,end}` with a WAV base64 data URL. [PCM interval rules](#pcm-media) |
| `play`, `pause`, `seek` | `play` takes `streamId,time,start,end` and optional positive `rate` (default `1`). `pause` takes `{}`. `seek` takes `time` and optional `playing` boolean. | The state fields of the `playback` notification. Publish an immediate event and then clock updates as applicable. [Seek behavior](#seeking-during-playback) |
| `statistics` | `signalId`, or `streamId` with `state`. Optional `start` and `end` bound the interval. The GUI uses signal statistics for **Fit scale to recording**. | `null` or numeric `min,max,mean`, with optional `count`, `duration` and `chargeC` in coulombs. A state query returns `duration` in binding units with optional `fraction` from 0 to 1 and interval `count`. |
| `setFilter`, `calibrate` | `setFilter` takes `signalId,value` where `value` is an advertised filter ID. `calibrate` takes `signalId,time,enabled` and uses `false` to clear the correction. | Acknowledgement or backend-defined state. |
| `freeze`, `resume` | `enabled` boolean. With a separate `resume` method use `freeze` for `true` and `resume` for `false`. A combined `freeze` method handles both values. | `{frozen}` with the resulting boolean state. |
| `saveSelection` | `streamId`, `visible` boolean and optional `fieldName`. Omit `fieldName` for the entire stream. | `{persisted}` with a boolean indicating whether the choice was stored. |

Image `src` fields in previews, stills and filmstrips use base64 data URLs with media type `image/png`, `image/jpeg`, `image/webp`, `image/bmp` or `image/gif`.

##### Time-slot lookup

Advertise the `timeSlot` capability for exact lookup by assigned range scope. A slot with positive duration covers `[time,end)`. Equal bounds identify a point at its start. Each mode takes a finite query time in the binding unit.

Use a `scopeId` from the current binding's catalogue. For an unknown scope, the reference desktop worker reports `unknownTarget` and the offline worker returns `null`.

| Mode | Match in the requested scope |
| --- | --- |
| `at` | Return the slot containing the query time, including an exact point hit. For pointer input, optional `start,end` bound the clicked raster column in binding time. If the query falls in a gap inside that column, choose the nearest slot intersecting `[start,end)`, preferring the earlier one on a tie. |
| `previous`, `next` | Find the nearest slot whose start is strictly earlier or later than the query time, including outside the viewport. Coincident starts count as one destination. Return the bounds of the last slot at that start in source order. |

A comparison translates the query and both returned bounds using the anchor of the addressed input. A source offering only rasterized slots can omit the capability. A binding with mixed sources can return `unsupportedFormat` for an individual scope. In either case, the viewer uses the visible `0x17` ranges for that scope at raster precision. [Range packet](#common-timeline-range-packet)

<a id="dynamic-signal-and-group-catalogue"></a>

#### Source catalogue and view configuration

Publish ordered groups, subgroups and leaves with stable IDs. Send revisioned replacements independently of viewports. Reassign only targeted bindings. Source removal updates every referencing tree. Remove groups and descendants atomically. Empty groups are valid.

| Catalogue member | Fields and defaults |
| --- | --- |
| `sourceId` | Required. Match the registration envelope. |
| `unit`, `origin`, `range` | Optional time unit of `ns` (default), `us`, `µs`, `ms` or `s`. `origin` is numeric, default `0`. `range` describes the full extent including hidden streams as `{start,end}`, with `start ≤ end`, or `null` when empty or unknown. Omission leaves the extent unknown. |
| `signals` | Required array, including `[]` for an empty source. Each signal supplies `id`, `streamId`, `label` (display string) and `graphType` (registered handle). Audio channels may omit `label` or supply an empty string. Optional `unit` and `fieldName` are strings. `hidden` and `infoOnly` default to `false`, `rangeScopeIds` to `[]`. `analysis` follows the [analysis sample interface](#analysis-sample-interface). Optional `filters` lists string or numeric filter IDs or `{id,label}` entries. `canCalibrate:false` suppresses calibration for that signal. |
| `streams` | Array of `{id,label,kind}` entries. `kind` is `values`, `audio` or `image`. Omit the array when tree nodes supply all nonmedia groups. Optional `fields` is an array. `audio` and `image` are optional objects. Optional `start,end` give playback bounds. `hidden` defaults to `false`. `status:"loading"` or an `error` string suppresses inspection for that stream. `description` and `blockCount` provide sidebar metadata. `sharedYScale:true` enables shared-scale requests. Providers can describe supported state statistics with a `states` array and an optional `defaultState` from that array. |
| `tree` | Optional ordered array. A group has `id,label,kind:"group",children` and a leaf has `id,label,kind:"signal",signalId`. A leaf can omit `signalId` if it equals `id`. An audio channel leaf may omit `label`. Group IDs may match stream IDs to use their metadata. With no tree, use the order in `streams`. |
| `graphTypes` | Array of `{handle,name,version}` registrations for the graph types in use. Handles are unique nonzero u16 integers within a binding. [Format rules](#graph-format-registration) |
| `rangeScopes` | Optional array of `{id,scope,streamId?,signalId?,blockTimeSlots?,infoLane?}`. `scope` is `source`, `stream` or `substream`. Use a nonzero u32 `id`. `blockTimeSlots` defaults to `false`. A signal's scope IDs or an [InfoLane's](GuiSpec.md#infolane) direct scope binding refer to this array. |
| `capabilities` | Array of supported method names, default `[]`. The GUI also accepts an object of method names mapped to booleans. The base RPCs apply regardless of advertisement. |
| `toolbar` | Optional map of GUI action IDs to button defaults. Send it in the registration catalogue. The viewer reads it once per binding registration. [Toolbar configuration](#toolbar-configuration) |
| Status and labels | Optional `title`, recording `label`, and `diagnostics` array of strings or `{message}` objects. `loading` and `frozen` default to `false` on a fresh view. |

Keep referenced IDs and graph registrations stable. Ordinary signals belong to a stream or same-ID group. A recording-wide tag lane may use its own signal. Fields have `name,label?,unit?,signalId?,section?`. Header fields read `inspect.header`, other fields use `inspect.records`. Unplottable fields omit `signalId`. Without fields, use tree leaves or stream signals keyed by `fieldName` or `label`. Audio metadata supports `format,bitDepth,channels,sampleRate`, image metadata `pixelFormat,width,height`.

A stream or substream scope can declare `infoLane:{id,label,text?,signalIds?,rangeTypes?}` for its `streamId` group. Use a stable row ID unique within the group. The row combines optional fixed `text`, timed content from the listed catalogue signals and the declaring scope's ranges. `rangeTypes` selects the range type codes to draw and defaults to all types. `blockTimeSlots` advertises scope support independently of the lane declaration. An advertised scope can return an empty result. Hosts can supplement a declared row with text or assigned signals using its group and row IDs. [InfoLane host configuration](GuiSpec.md#infolane)

Use `infoOnly:true` on a signal dedicated to an InfoLane, such as a Slices signal carrying word intervals. The signal has a regular catalogue ID and graph registration. Its content is requested through the lane and omitted from the selectable measurements and audio channels. A restricted assignment retains scopes of assigned signals and stream scopes with InfoLane declarations for explicitly assigned groups, including groups without signal leaves. Include the same-stream `infoOnly` signals referenced by those retained declarations. [SDS declarations](BackendExampleSpec.md#sds-time-slot-boxes)

A stream can declare `vector3D:{inputs,label?}` for a [Vector3D view](GuiSpec.md#vector3d). Use three distinct scalar analysis signal IDs of that stream in X, Y, Z order with the same value unit. The default label is **3D vector**. Keep the declaration in bindings that contain all three inputs and in captures of those inputs. Requests for this view use the declared input order. [SDS example](BackendExampleSpec.md#sds-vector-view)

#### Toolbar configuration

The optional `registered.catalogue.toolbar` object gives defaults for known GUI action IDs. Each entry can set either or both boolean fields. `enabled: false` omits the action from the toolbar and its configuration menu. For an enabled action, `visible: true` initially checks the menu item and shows the button. `visible: false` offers it only in the menu. Omitted fields inherit the GUI or host profile. Most actions are enabled when applicable. `pauseUpdates` defaults to disabled and hidden.

```json
{
  "toolbar": {
    "pauseUpdates": { "enabled": true, "visible": true },
    "end": { "visible": false },
    "guides": { "visible": true }
  }
}
```

In this example, pause and the horizontal guide start on the toolbar, and Jump to End starts in **…**. The shorthand `true` sets both fields to true, and `false` disables the action. The GUI ignores unknown IDs, unknown fields and non-boolean field values. Host restrictions, required backend capabilities and read-only or focused views still determine which actions are applicable. [Action IDs](GuiSpec.md#host-options)

The profile stays fixed until the next registration. Later catalogue updates can change capabilities and data. A user can change checkmarks for the current view or reset them to the registered defaults. Toolbar configuration is an optional protocol 1.0 field and requires no discovery RPC. [Registration and versions](#desktop-binding-and-control-messages)

<a id="graph-type-registration"></a>

#### Graph format registration

Register `{handle,name,version}` per graph. Use the binding’s mapping. XyGraph, Tags, Slices and Filmstrip v1.0 default to 1–4. Reserve 5/6/7 for Spectrogram/Vector3D/SampleVectors. Request these derived handles only for eligible analysis inputs.

Select renderers by registered name. For an incompatible format choose a distinct name and install a [renderer and decoder](GuiSpec.md#renderer-registration). On Node, `registry.register(handle,encode)` takes a nonzero u16 handle. `encode(request,trace,dataRevision,values)` returns the complete Uint8Array message. Unsupported targets yield `viewportError:unsupportedFormat`. A native custom format needs a matching encoder in the offline worker and a browser decoder. [Binary version rules](#common-graph-block-header)

### Session UI events

All desktop GUI/worker traffic uses the authenticated session WebSocket in both directions, including mouse input, cursor, inspection, shell commands, detached media, graphs and ranges. The sole VS Code bootstrap state call is `setState` for restoration. Offline reports use the same protocol over a local worker port.

Negotiate `uiEventVersion:1` in both `register` and `registered`. Without agreement, use viewport/RPC only. With it, send one JSON text envelope per event as below. Commands requiring a result remain RPCs.

```json
{"type":"uiEvent","version":"1.0","sessionId":7,"name":"wheel","params":{"deltaX":0,"deltaY":-120,"deltaMode":0,"anchor":0.4,"action":"zoom","shiftKey":false,"ctrlKey":false,"altKey":false,"metaKey":false,"start":1200,"span":400,"viewportRevision":8}}
```

Validate active session, direction, role, version, case-sensitive name and payload. Ignore unknown optional fields. Reconnect starts a new session without replay. Input modifiers are booleans `shiftKey,ctrlKey,altKey,metaKey`. Bind subscriptions and state to one session.

| Event | Direction and payload |
| --- | --- |
| `wheel` | GUI → worker. Offer every handled wheel event. Finite native `deltaX,deltaY`, `deltaMode` 0/1/2, horizontal `anchor` in [0,1], `action` pan/zoom, modifiers, applied `start,span,viewportRevision`. Reproject/request immediately, independently of the worker observer. |
| `pointer` | GUI → worker. `phase` down/move/up/cancel, `pointerId,pointerType,button,buttons,anchor,time`, modifiers and optional lane `streamId,signalId`. Resolve gestures/hits in the originating GUI. |
| `viewState` | Frontend → worker, with a patch of the fields in [view state](#presentation-state). Merge patches per binding. The host persists the panel snapshot and recording preferences. |
| `panelChoices` | Frontend → worker, with boolean `streams` and `signals` maps for catalogue-generated choices. Update the panel snapshot only. |
| `ready`, `mediaReady` | Frontend → worker, empty payload. Notify the owning host after initial GUI registration or the first media image. |
| `openSignal`, `openMedia` | Frontend → worker → host. Signal takes `{id,inputs,title?,viewState?}` with 1–8 assigned input IDs. Media takes `{streamId,time,mode,title?}` with mode `video` or `image`. The host creates the window. |
| `export` | Frontend → worker → host. Supply `{format,streamIds,signalIds}` with optional `start,end,cursor,visibleStreams,visibleSignals,shownViews,waveformRows,timelineLayers,timeSlotOverlays`. For `html` and `analysis` these selections initialize the report view. For `csv` and `tsv` they select the table data. |
| `exportRequest` | Host → worker → addressed GUI with `{format}`. The GUI replies with its current export selection. |
| `mediaTime`, `mediaControl` | Parent → worker → linked video window sends `{streamId,time,playing,seek?}`, with boolean flags. Video window → worker → parent sends `{streamId,time,action}` with action `play` or `pause`. A still image keeps its original time. |

JS helpers from `cmsis-timeline-ui/ui-events` include `UI_EVENT_VERSION`, `uiEvent(sessionId,name,params)` and `validEvent(message,sessionId,'toWorker'|'toGui')`.

#### Event delivery under load

Per session and direction, deliver the first event immediately. While its handler runs, retain one pending entry per key. Replace a matching entry at the newest arrival position. On completion dispatch the oldest survivor immediately. During A1, arrivals A2/B1/A3 deliver B1 then A3. Synchronous handlers need no timer. Registration, RPCs, viewport/cancel, binary blocks and acknowledgements progress independently.

| Event family | Replacement key and payload |
| --- | --- |
| `uiEvent` | Key by `name`. For `pointer`, include `pointerId` and `phase` so a move cannot replace a release. For `mediaTime` and `mediaControl`, include `streamId`. Repeated pending shell commands of the same name also use the newest arguments. A wheel observer uses the latest absolute `start,span,viewportRevision` to recover the complete view after skipped deltas. |
| State updates | `viewState` is a patch. Retain the last supplied value per field, respecting intervening `panelChoices` snapshots of the visibility maps. In a pending `mediaTime`, retain a requested seek until delivery and use the newest time and playback flags. |
| Worker notifications | Key by notification `type`, including adapter-defined notifications. Catalogue and playback carry full snapshots. Preserve the most recent explicit `data.range` until a newer complete catalogue or an explicit range supersedes it. |

Negotiate `eventFlow:1` with UI events in both registration messages. Queue at the sender with one unacknowledged event per direction. Use positive u32 `deliveryId` starting at 1, wrapping from `0xffffffff` to 1. Reply `{"type":"eventAck","version":"1.0","sessionId":7,"deliveryId":1}` when the handler returns or its promise settles, including handled failure. For native actions wait for host listeners. A linked-media relay completes on acceptance into its own bounded queue.

Accept only the next delivery ID. Acknowledge a well-formed expected header even if its event is ignored. Ignore duplicates, out-of-order IDs and malformed, stale or mismatched acknowledgements. Disconnect discards active and queued deliveries. Legacy peers omit delivery headers. Receivers still coalesce during async work, but bounded sender queues require negotiation. During a catalogue read, coalesce updates into one fresh read afterward.

JS endpoint: `new SessionEvents({sessionId,direction,flow,write,handle,onError})` from `cmsis-timeline-ui/ui-events` (also exports `EVENT_FLOW_VERSION`). Set incoming direction to `toWorker` or `toGui` and flow to the negotiated version. `write(frame)` sends immediately, optionally returning false on disconnect. `handle(frame)` returns its completion promise. `onError(error)` reports failure. Outgoing `send(frame)` returns acceptance. Pass unmatched incoming JSON (`receive(frame) === false`) to RPC/control dispatch and binary directly to the viewport decoder. Call `close()` on disconnect.

<a id="viewport-data"></a>

### Viewport protocol

Request one raster for visible traces/scopes. Return one binary message per successful target, including data entering from outside the view. Playback, full frames and exports use separate calls. JSON `version` and binary `major,minor` are independent.

#### Viewport request

```json
{
  "type": "viewport",
  "version": "1.0",
  "sourceId": "capture-1",
  "sessionId": 7,
  "requestId": 42,
  "viewportRevision": 3,
  "start": 1000,
  "end": 1060,
  "t0": 1000,
  "dt": 10,
  "width": 6,
  "traces": [
    {"traceId": 11, "signalId": "voltage", "graphType": 1, "height": 48, "scale": {"mode": "fixed", "min": 0, "max": 4095}},
    {"traceId": 12, "signalId": "current", "graphType": 1, "height": 64, "scale": {"mode": "fixed", "min": 0, "max": 4095}}
  ],
  "rangeScopeIds": [5]
}
```

| Fields | Contract |
| --- | --- |
| `sourceId`, `sessionId` | Match the active binding. Trace/scope IDs and both revisions are positive u32, as are session/request IDs. |
| `requestId`, `viewportRevision` | Allocate a fresh request ID per session request. Advance viewport revision on time or geometry change. A refresh may reuse the revision. Start a new session before counter wrap. |
| `start`, `end` | Finite wall-clock bounds of the visible interval `[start, end)` in the session unit, with `start < end`. |
| `t0`, `dt`, `width` | Finite column-zero time, finite positive column duration and integer column count `W`. Include exactly the columns intersecting the visible interval, including partial edges. XY requires `1 ≤ W ≤ 32766`. Width/height use CSS pixels. |
| `traces` | Per presentation send a unique request-local `traceId`, catalogue `signalId`, registered `graphType` and positive integer `height`. Retain the row/trace binding. Several presentations may share a signal. Use `[]` for a request that only needs ranges. |
| `scale` | XyGraph accepts `{"mode":"auto"}` or `{"mode":"fixed","min":…,"max":…}`. Fixed limits must be finite with `min < max`. Each graph type defines its own request parameters. |
| `includeTimeSlots` | Optional boolean. The GUI sends true when a visible lane requires time slots through its range binding or its enabled overlay. Workers that advertise `blockTimeSlots` omit type `0x17` when false and continue to return quality and other ranges. Omission retains the original protocol behavior for older clients. The flag applies to the request. Each lane decides whether to draw the returned time slots. [Context menu](GuiSpec.md#rows-navigation-and-cursors) |
| `rangeScopeIds` | Request the applicable scopes of the requested traces and any scopes directly bound to visible lanes. List each assigned scope at most once. `[]` requests none. Each listed scope receives a result even if empty, independently of trace results. |

#### Delivery and failures

- Pin one source snapshot/data revision per request. Return one terminal result per trace and requested scope in any order. A header-only success clears its target. Finish when all terminate.
- Route by connection and `(sessionId,requestId,kind,targetId)`. Match graph to trace ID/type or range to scope, plus active binding, raster and viewport revision. Retire only superseded/removed routes. Closing or replacing a connection retires all. Ignore unknown, retired or duplicate results.
- Validate lengths, version and full payload before replacing cached data. A bad routing prefix fails all pending session exchanges. The first valid block establishes the revision. A conflicting block fails its target. Preserve previous drawable data on failure.
- Partial trace refresh preserves sibling range routes. Keep a directly requested range route and cache entry while a visible lane still uses its scope, even if all traces are retired. Reproject cached ranges during pan and zoom until a current matching reply arrives. An empty success clears the cached ranges for that target. Paint ready graphs and ranges as they arrive. Failed range coverage remains unknown.
- The GUI recovers a refused send using current viewport state. For an explicit `readFailed`, it may issue one automatic retry of affected work as an ordinary `viewport` with a fresh request ID. Apply the usual snapshot and routing rules to that request.

Validate shared fields and unique IDs before dispatch. Unknown signals/unsupported graphs fail individual valid entries. `viewportError` addresses `kind:"graph"|"ranges"` and target ID, or `"request"` with target 0 for all remaining targets. Codes: `invalidRequest,unknownTarget,unsupportedFormat,readFailed`. Optional `message`. Treat unknown codes as failures of the addressed target.

```json
{"type":"viewportError","version":"1.0","sessionId":7,"requestId":42,"viewportRevision":3,"kind":"graph","targetId":12,"code":"readFailed"}
```

Send `{"type":"viewportCancel","version":"1.0","sessionId":7,"requestId":42,"viewportRevision":3}` to cancel. The GUI retires pending targets immediately, including in-flight replies. The worker may stop outstanding work. Minor versions may add optional JSON fields. Incompatible changes require a new major.

### Common graph block header

Version 1.0 starts graph and range messages with this 32-byte prefix. Offsets are bytes. Integers are unsigned, multibyte fields little-endian, with no implicit padding.

| Offset | Type | Field | Meaning |
| ---: | --- | --- | --- |
| 0 | u32 | `blockBytes` | Complete message length in bytes. |
| 4 | u16 | `headerBytes` | Complete header length and payload offset. |
| 6 | u8 | `major` | Block format major, initially 1. |
| 7 | u8 | `minor` | Block format minor, initially 0. |
| 8 | u16 | `graphType` | Registered graph handle, zero for ranges. |
| 10 | u8 | `kind` | 1 for graph data, 2 for common ranges. |
| 11 | u8 | Reserved | Zero in version 1.0. |
| 12 | u32 | `sessionId` | Active binding’s session. |
| 16 | u32 | `requestId` | Originating GUI request. |
| 20 | u32 | `targetId` | Requested `traceId` (kind 1) or scope ID (kind 2). |
| 24 | u32 | `viewportRevision` | Echo the request revision. |
| 28 | u32 | `dataRevision` | Pinned source snapshot revision. |

Validate `blockBytes == message length` and `32 ≤ headerBytes ≤ blockBytes`, then check the format’s minimum header length. Dispatch by `kind,graphType,major`. Start payload at `headerBytes`. The routing prefix is fixed for protocol major 1. A compatible minor can append optional header fields while preserving previous offsets and payload meaning. A changed interpretation requires a new supported major.

### Common timeline range packet

For one scope use `kind=2, graphType=0, headerBytes=48`, with binary64 `t0,dt` at offsets 32,40. Echo the request raster and take width from the request. Each five-byte record is `{X1:u16, X2:u16, what:u8}`. Store both columns as `X+1`, little-endian. Intervals cover `[X1,X2)` and may end at `W`. Equal endpoints mark a point. Payload length must be a multiple of five, including zero.

| Code | Range type |
| --- | --- |
| `0x01` | Data gap |
| `0x02` | Time unreliable |
| `0x03` | Data error |
| `0x04` | Capture overflow |
| `0x05` | Measurement out of range |
| `0x06` | Incomplete capture |
| `0x10` | Highlight |
| `0x11` | Dim |
| `0x12` | Outline |
| `0x13` | Marker |
| `0x14` | Run start |
| `0x15` | Run stop |
| `0x16` | Display clipping |
| `0x17` | Time slot |

[Layer painting, stacking and colors](GuiSpec.md#shared-timeline-ranges)

### XyGraph binary format

#### Block framing

Use `kind=1, headerBytes=64` for XyGraph 1.0. The prefix is followed by four little-endian binary64 fields.

| Offset | Field | Meaning |
| ---: | --- | --- |
| 32 | `t0` | Requested wall-clock time at column zero. |
| 40 | `dt` | Requested wall-clock duration per column. |
| 48 | `yMin` | Effective lower scale limit in signal units. |
| 56 | `yMax` | Effective upper scale limit in signal units. |

Echo `t0,dt` and fixed limits. Nonempty blocks require finite `yMin < yMax`. Empty auto limits are two positive zeros. An empty block in either mode clears points. A valid left carry makes a block nonempty.

The payload is an even number of bytes. Its first word, when present, **must be an X anchor**. Each anchor starts at least one point. Emit occupied columns in strictly increasing order. Encode an incoming hold first as `X(−1) Y` with applicable hold annotations. The last occupied column is at most `W−1`. A final `RightContinuation` authorizes extending that last hold to the exclusive raster end.

#### Word format and decoding

Each word is little-endian u16. Bit 15 clear gives a new X anchor with `X+1` in bits 14–0. Reserve `−1` and the exclusive right boundary, allowing `1…32766` requested columns. Bit 15 set gives a type in bits 14–12 and a 12-bit payload in bits 11–0.

| Type bits | Meaning |
| --- | --- |
| `000` | `Y` |
| `001` | `Ymin` |
| `010` | `Ymax` |
| `011` | `Ynext` |
| `100` | Annotation header |
| `101` | Annotation data word |
| `110`, `111` | Reserved |

#### Point and series boundaries

| Word or boundary | Decoder action |
| --- | --- |
| X | Finalize the preceding point and its annotations, close the series and begin one at the explicit column. |
| `Y` | Complete `min=max=next=Y` and advance the implicit X by one. The series stays open. |
| `Ymin Ymax Ynext` | Assemble one point in this order. `Ynext` completes its geometry and closes the series. Require a fresh X before the next point. |
| Annotation header | Attach to the preceding complete geometry at its original X, including after `Ynext`. Bits 11–4 give subtype and bits 3–0 count 0–15 following annotation-data words. Skip unknown subtypes by count. |
| Next point, anchor or block end | Finalize the preceding point and its annotations. End of block closes the series. An interrupted triple or truncated annotation is malformed. |

| Subtype / header | Payload and effect |
| --- | --- |
| `0x01` / `0xC010` | No data words. `TraceOverflow` marks the point and its outgoing hold. |
| `0x02` / `0xC026` | `Cycles` is signed int64 in two’s complement. Send six tagged 12-bit chunks, least significant first. Only the low four payload bits of chunk six are used (14 bytes total). |
| `0x03` / `0xC031` | One data word with 2-bit fields for `min,max,next` at offsets 0, 2, 4. Codes 0/1/2 mean in range/below/above. Emit if at least one value clipped before quantization. |
| `0x04` / `0xC040` | No data words. Append `RightContinuation` once, after every other annotation on the final point (including a lone carry). Source adapters set `continuesRight:true` only with a later same-signal observation at or beyond `T0 + W × Δt` in that snapshot. |

Adjacent single values use `2 + 2N` payload bytes, triples `8N`, before annotations.

### Item blocks

Use `kind=1, headerBytes=48`, binary64 `t0,dt` at 32,40, then a UTF-8 JSON item array. Zero payload is an empty result.

| Format | Fields and rules |
| --- | --- |
| Tags | Integer `x,x2`, string `text`, optional `scope` (`recording` or `stream`), `streamId` for stream tags, optional `className`. `x2=x` is a point. Intervals `[x,x2)` also supply a common highlight. |
| Slices | `{"x":4,"x2":9,"text":"Running"}` covers columns 4–8. Clip endpoints. An instant can occupy one column. The adapter defines how to reduce overlapping items. |
| Filmstrip | `src` is a cropped bitmap data URL, `x,width,height` the destination in raster pixels and `time` the original frame time. Emit the last frame starting per occupied column and a still-visible frame entering from the left. Clip at viewport and next anchor. |

Return all intersecting slices, including states active at the left edge. Reduce dense input to the requested width.

With `acceptSourceRect:true`, size filmstrip destinations to lane height and cap encoded bitmaps at native resolution. Round the transmitted source crop start down and end up. Send exact `sourceX,sourceWidth,sourceHeight` relative to that crop for magnification. With `filmGuard:2` extend the bitmap at its right edge by up to two display columns, bounded by the full frame. `guardRight` reports available reserve (default zero). `width` and `sourceWidth` describe nominal exposed pixels. Sample extra columns at the same scale. Without the option, cap transmitted height at native height and send a one-to-one crop for local scaling. [Filmstrip geometry](examples/backends/viewer-backend/filmstrip.js)

### Derived graph blocks

Include `analysis` in the viewport trace. Validate every input against the session assignment. `signalId` is the first input. Spectrogram takes one input, Vector3D takes the stream's declared tuple in axis order and SampleVectors takes one to eight inputs. Integer `spacing` is in `[8,512]`. Optional finite `at` requests an exact cursor tuple for vector formats. Echo the trace ID, revisions and raster.

```json
{"traceId":8,"signalId":"axis.x","graphType":6,"height":100,
 "analysis":{"inputs":["axis.x","axis.y","axis.z"],"spacing":64,"at":125000000}}
```

| Format | Block payload and bounds |
| --- | --- |
| Spectrogram | Little-endian 60-byte header, common graph kind 1. At offsets 48, 56 and 58 store f64 sample rate in Hz, u16 columns and u16 bins. Read payload at `headerBytes`. Exactly `columns × bins` unsigned bytes follow in column-major order, ascending frequency. Columns are `min(256, width)`, bins are `N/2 + 1`. Code 0 marks a missing window. Codes 1 to 255 linearly encode −90 to 0 dB. Both dimensions are zero for an empty result. |
| Vector3D and SampleVectors | Use the 48-byte common item header and a UTF-8 JSON array or empty payload. Divide the raster into half-open tiles of `spacing` columns. Read the latest observation in each tile for each input. Emit `{"x":12,"values":[1,2,3]}` only if all latest observation times agree. An optional finite `time` gives that common observation time in binding units, including its position within the column. The column is the floor of the time's raster coordinate. For `at`, apply the same agreement rule to the latest sample at or before the cursor, append `{"cursor":true,"time":125000000,"values":[1,2,3]}` if available. Missing or asynchronous inputs leave the tuple absent. |

### Two-trace conformance example

Use the [viewport request](#viewport-request), a nanosecond clock, graph handle 1 and data revision 9. Fixed limits `[0,4095]` make values equal to their Y codes.

| Signal | Samples as (wall-clock time in ns, value) | Marking |
| --- | --- | --- |
| `voltage` | (985, 256), (1027, 512) | None. The sample at 985 supplies the left carry. |
| `current` | (1011, 512), (1013, 3072), (1017, 2048), (1044, 1024) | `TraceOverflow` on the aggregated point containing the first three samples. |

**Trace 12 (`current`), 78 bytes.** `X(1) Ymin(512) Ymax(3072) Ynext(2048) TraceOverflow X(4) Y(1024)`.

```hex
4E 00 00 00 40 00 01 00 01 00 01 00 07 00 00 00
2A 00 00 00 0C 00 00 00 03 00 00 00 09 00 00 00
00 00 00 00 00 40 8F 40 00 00 00 00 00 00 24 40
00 00 00 00 00 00 00 00 00 00 00 00 00 FE AF 40
02 00 00 92 00 AC 00 B8 10 C0 05 00 00 84
```

**Trace 11 (`voltage`), 72 bytes.** `X(−1) Y(256) X(2) Y(512)`.

```hex
48 00 00 00 40 00 01 00 01 00 01 00 07 00 00 00
2A 00 00 00 0B 00 00 00 03 00 00 00 09 00 00 00
00 00 00 00 00 40 8F 40 00 00 00 00 00 00 24 40
00 00 00 00 00 00 00 00 00 00 00 00 00 FE AF 40
00 00 00 81 03 00 00 82
```

**Scope 5, 48 bytes.** Empty matching range batch. The XY sample annotation still applies.

```hex
30 00 00 00 30 00 01 00 00 00 02 00 07 00 00 00
2A 00 00 00 05 00 00 00 03 00 00 00 09 00 00 00
00 00 00 00 00 40 8F 40 00 00 00 00 00 00 24 40
```

[Expected pixels for either delivery order](GuiSpec.md#two-trace-drawing-example)

<a id="backend-interface"></a>

## Source semantics

### Time representation

Use finite IEEE 754 binary64 wall-clock times in the binding unit (default ns), relative to its origin (default source start). Aligned bindings share both. Convert clocks and retain original timestamps for source-precision queries. Reduced XY points use column times. Optional signed int64 `Cycles` belong to the observation supplying `next` and retain all bits.

### Analysis sample interface

Eligible signals advertise `analysis:{kind,sampleRate?,duration?}`. Advertise `scalar` for each XyGraph signal with access to source observations, including PCM channels. Advertise `luma` for frame brightness. Both enable a separately switchable spectrogram. Use Hz for rate and binding units for duration. Local Node sample-reader signature:

```ts
readAnalysisSamples(
  query: {signalId: string; start: number; end: number; limit: number; last?: boolean},
  context: {signal?: AbortSignal}
): Array<{time: number; value: number}> | Promise<Array<{time: number; value: number}>>
```

Read finite observations before display reduction from one revision in ascending time over `[start,end)`. Return first `limit` or, with `last:true`, last `limit` in ascending order. Empty yields `[]`. Honor cancellation. Adapters convert between source and binding time. Reports embed samples or per-frame brightness.

### Seeking during playback

The worker owns stream selection and clock. `seek({time,playing:true})` continues within the current interval. `false` holds the exact time. If omitted, clamp a running clock to its interval or leave a paused clock paused. Play/Pause/Seek supersede each other per session. Resume ordered ticks after the matching acknowledgement. [GUI seeking](GuiSpec.md#seeking-during-playback)

### PCM media

Intersect `[time,end)` with the PCM extent. Empty intersection succeeds with `null`. Otherwise return a WAV with clipped bounds and `ceil((end−start) × sampleRate / unitsPerSecond)` interleaved frames. Fill every uncovered playback frame/channel with digital silence, including all-gap requests (8-bit unsigned `0x80`, signed 16/24/32-bit zero). Unreadable recorded data is `readFailed`, unsupported format `unsupportedFormat`.

Capture audio metadata supplies `sampleRate` in Hz, `channels,bitDepth`. Derive missing playback bounds from ordered blocks even without `blockCount`. No bounds or blocks means empty extent. Default `audio.framePeriod` to `unitsPerSecond / sampleRate`. [Renderer handling of null](GuiSpec.md#audio)

## Graph data contracts

### Reduction and coordinates

Use one column per CSS pixel. Divide time/div by its CSS width for `Δt`. Align columns to the timeline origin at each zoom, clipping partial edges. Assign a sample to `X = floor((time − T0) / Δt)`, displayed at `T0 + X × Δt`. Visible columns are `0…W−1`.

Reduce each occupied column to its `min`, `max` and last source-ordered value `next`. Encode one `Y` if all three quantized codes are equal, otherwise `Ymin Ymax Ynext` with `min ≤ max`. The adapter defines a stable source order for ties. If the signal has a valid incoming hold, start with `X(−1)` at raster time `T0 − Δt`. A later same-signal observation at or beyond the right boundary, even at the same value, authorizes `RightContinuation`. A viewport entirely after the last observation is empty. Cursor lookup still returns the last source value.

### XY scale encoding

| Mode | Worker contract |
| --- | --- |
| Auto (default) | Fit the visible extrema, outgoing levels and valid left carry. Recompute on zoom, pan or data change. For constant `v`, use distinct finite limits that contain it. Empty auto results carry `[0,0]`. |
| Fixed | Keep limits during navigation. Clamp out-of-range values and annotate which of `min,max,next` clipped low or high. A value exactly at a limit is valid. |
| Normalization | Map `[lo,hi]` to `[0,4095]` bottom to top after clamping. Round to nearest, ties up. Send effective limits with the block. |

See [Y scale and clipping](GuiSpec.md#y-scale-and-clipping) for display behavior.

### Spectrogram analysis

Use a numeric/PCM channel or one brightness observation per video frame. For brightness, average an 8 × 8 cell-center grid of decoded pixels using `0.2126 R + 0.7152 G + 0.0722 B`.

Use the declared rate or estimate it from up to 128 raster observations. Of the sorted positive intervals, take index `floor(count/2)`. Convert this interval to Hz. At evenly spaced column centers apply a periodic Hann window of length `N = 2^floor(log2(max(8, min(256, 2 × laneHeight, available))))`. Here `available = 1 + duration / samplePeriod`, or 256 without a declared duration. Interpolate across at most 1.5 sample periods. Compute one-sided FFT amplitudes including DC and Nyquist. Scale to the raster peak over 90 dB. Incomplete windows are missing. [Payload](#derived-graph-blocks) · [Display](GuiSpec.md#spectrogram)

## Portable capture and view state

### Create and reopen an interactive HTML report

For HTML or analysis export the owning host calls `exportCapture({})` with source-wide authority. Include all inputs and hidden streams over the full recording in binding time. Zoom, filters, GUI assignment and cache do not limit this export. A GUI session retains its assignment limits. Explicit `streamIds` restricts programmatic exports. Await indexing. Include pending live data, all retained observations, ties in source order, inspection records, tags, quality and original media. Missing required input yields `readFailed` naming it. A source lacking complete observations omits the capability and returns `unsupportedFormat`.

| Capture member | Portable form |
| --- | --- |
| Root | `{label,unit,start,end,catalogue,streams,tags?}`. Use stable catalogue IDs and the same unit at root and in the catalogue. For earlier/minimal captures the viewer takes its time unit from the catalogue. Missing tags mean an empty list. |
| Streams and signals | Join each `streams[].id` and `streams[].signals[].id` to its catalogue entry. A numeric signal carries ordered `samples:[{time,value,rawValue?,display?,timeslot?}]`. Keep exact raw integers as decimal strings when necessary. Stream bounds and sample times use the binding unit. Preserve the original block tick as `timeslot` for SDS samples, including when binding time is aligned for comparison. |
| Text intervals | A Slices signal can carry ordered `samples:[{kind:"interval",time,end,display}]`. Store both endpoints in binding time and the label in `display`. Rasterize each interval over `[time,end)`, including intervals that enter from the left, and leave gaps empty. [Item blocks](#item-blocks) |
| Inspection and media | `streams[].blocks[]` groups observations in time order. Each block has `time` and may carry `end,header,records` as in [inspect](#rpc-parameters-and-results). A media block carries `audio:{src,start?,end?,framePeriod?}` with original interleaved PCM in a WAV, or `frames:[{src,width,height,time,luma}]` with full images. Frame period is in binding units and may be zero. |
| Ranges and tags | Stream `quality[]` contains `{time,end,what,rangeScopeId?}`. Source `tags[]` contains `{time,end,text,scope,streamId?,className?}`. Comparison tags may carry `sourceId,sourceStreamId,sourceLabel` to identify the original source. [Range encoding](#common-timeline-range-packet) · [Tag items](#item-blocks) |

Preserve InfoLane declarations, bound scope data and referenced annotation signals with their samples in the capture. Offline lookup uses the original slot bounds from `streams[].blocks` for a block-time-slot scope, or from `streams[].timeSlotsByScope[scopeId]` for individually aligned comparison inputs. Preserve both endpoints of text intervals on the same clock. Measurement tables and numeric evidence exclude `infoOnly` signals. [SDS and comparison slots](BackendExampleSpec.md#sds-time-slot-boxes)

Package capture, viewer assets, worker, custom views and initial state in one HTML file. [Example writer and bundle](BackendExampleSpec.md#html-report-integration)

**Offline bootstrap.** Embed capture, state and options as script-safe JSON. Inline assets/font and create a browser Worker from embedded code. Before registration post `{type:"init",capture,signalIds?}` (optional focused assignment). Mount with local `transport` and `onAction`. Parse outgoing JSON text into worker messages. Deliver incoming objects or ArrayBuffers through `onmessage({data})`. [Mount options](GuiSpec.md#host-options)

**Report state.** Apply `waveformRows` from state at mount when supplied. On ready, restore `start,end,cursor,streamIds,signalIds` and optional `shownViews,timelineLayers,timeSlotOverlays`. For visibility use `visibleStreams,visibleSignals` when provided, otherwise the corresponding ID lists. For a detached analysis, include its input IDs in `signalIds` and its presentation ID in `shownViews`. Start with the derived view selected and its source curves unchecked. Re-export the full capture with the new view state. [Persisted panel state](#presentation-state)

### Presentation state

The host may persist `viewState` per view and restore it on mount. Fields are optional. Store `unit,start,span,cursor`, nonnegative `scrollTop` in CSS px, `focus:{stream,signal?,lane?}`, `shownViews`, `timelineLayers`, `timeSlotOverlays` and boolean `streams,signals` visibility maps keyed by stable IDs. Use catalogue defaults for new IDs. The host chooses its storage and source key. Divider width is session-local.

`shownViews` stores selected presentation IDs. `timelineLayers` stores overrides for range overlays (`range:<decimal what>`), the time grid (`grid`) and toolbar toggles (`marker,cursor,guides,labels`). On restore ignore legacy `graph:<format>`, `view:<definition-id>` and the window-wide `range:23` override. `timeSlotOverlays` stores an array of enabled lane IDs as JSON strings of `[streamId,signalId]`. Use a null signal ID for a combined lane, including raw audio and video. All other lanes start with the overlay off.

Each group's selected time slot is local to the current session. Reopening a view restores its overlay settings and starts with slot highlighting off in every group. [Time-slot selection](GuiSpec.md#time-slot-selection)

## Reference Node integration

A source adapter implements local calls for the shared Node worker, which handles registration, wire encoding and session dispatch. [Controller and binding lifecycle](BackendExampleSpec.md#reference-node-controller)

A CommonJS adapter exports `openSource(sourceOptions,{notify,signal,registry})` returning a source or promise. Call `notify('catalogue')` or `notify('data', {range})` (payload optional). Session or request context is `{sessionId,signal,notify}`, with an AbortSignal for its lifetime. Implement [RPCs](#rpc-parameters-and-results) as `method(params,context)`.

| Source method | Return to the reference worker |
| --- | --- |
| `catalogue(context)` | [Source catalogue](#source-catalogue-and-view-configuration). The worker applies the assignment. |
| `viewport(trace,request,context)` | XY returns `{points:[{x,min,max,next,overflow?,cycles?}],yMin?,yMax?,continuesRight?}` with source Y values in increasing column order. Item formats return `{items:[…]}`. Spectrogram uses `{pixels,rate,columns,bins}`. The registry encodes the wire block. |
| `ranges(scopeId,request,context)` | Array of `{x1,x2,what}` in raster columns, including an empty array. |
| `snapshot(request,context)?` | Return an immutable reader for this viewport. The worker awaits the distinct reader’s optional `release()` once all targets finish, fail or cancel. With the source itself as reader, a revision change fails unfinished targets. |
| `onViewerInput(name,params,context)?` | Observe timeline input and return its completion promise. |

Optional `openSession(context)` and `closeSession(context)` manage session resources. Shutdown awaits `source.dispose?.()`. Derived views use [analysis reads](#analysis-sample-interface).

List additional host RPCs in `source.publicMethods` and GUI-callable ones also in `source.viewerMethods`. Implement and validate each method on the source. [UI events](#session-ui-events) use direction-specific schemas.

## Interface acceptance

| Exercise | Expected |
| --- | --- |
| Block host handlers in both directions. Send 1,000 pointer moves then release. | One unacknowledged event per direction. Latest pending move then release arrive. Cursor RPC, binary graph and sibling session progress. Repeat offline. |
| Bind a group by ID in a catalogue with only `streams` and `signals`. Export scalar observations with bounds and no optional block count. | The assigned group retains its signals. Offline Fit covers the selected stream bounds and cursor lookup returns its source values. |
| Register `XyGraph` 1.0 on handle 23. Request the same trace online and offline. | Both sessions return an XY block with handle 23 and the same points. |
| With a visible InfoLane, send `traces:[]` and its assigned `rangeScopeIds:[5]` on desktop and offline. | Each worker returns one range result for scope 5 at the requested raster. A late reply from a superseded request leaves the current lane data intact. |
| Query adjacent slots and a point with `timeSlot` on desktop and in the exported report. | Both return the same original bounds, resolve a point in the clicked column and step strictly between distinct starts. An `at` query in a gap without pixel bounds returns `null`. |
| Assign an audio channel whose scope binds an `infoOnly` Slices signal. Export and reopen the recording. | The assignment includes the annotation signal. Live and offline viewports return the same labels and empty pauses. The measurement table contains the selected channel's samples only. |
| Request a spectrogram with the catalogue time unit omitted, then with explicit `unit:"ns"`. | Both requests use the same clock and yield the same raster. |
| Seek into a 1 s gap at 1 kHz stereo, then read across the next block. Repeat at 8/16/24/32 bits. | Desktop/HTML return 1,000 silent stereo frames then original frames at their positions. Bounds clip. Read starting at stream end returns null. |

Run the [minimal exchange](#minimal-xy-backend-profile) with opaque IDs and empty capabilities, then the [two-trace fixture](#two-trace-conformance-example). Equivalent inputs must produce equivalent GUI results across sources. [Known reference implementation differences](BackendExampleSpec.md#portability-of-the-reference-implementation)

### Interface open questions

- Dense slice reduction and loss reporting.
- State-statistics intervals, denominators and backend precision. Payload limits for large recordings and row counts.
- Additional sample annotations, including overflow counts and interoperable quality/provenance for estimated extrema when a provider supplies sampled values.
- Source-data requirements for additional drawing modes, including the order of extrema for a connected Line.
