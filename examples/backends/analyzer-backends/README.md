# CMSIS Timeline UI source adapters

These example adapters supply trace and measurement data to CMSIS Timeline UI. In a local checkout, run `npm ci` at the root, then `npm run build:analyzer-backends` to build the example extension or `npm run package:analyzer-backends` to create its VSIX in `artifacts/`.

A VS Code host can activate the installed `local.timeline-analyzer-backends` extension and call its `createController(sourceOptions)` method with one of the configurations below. For direct Node integration, create a `BackendController` with this package's entry point as `adapterPath` and the same `sourceOptions`. Share one controller per source. Each `openView()` creates an independent viewer binding on the same worker. The host calls `dispose()` after closing its last view. [Controller API](../../../BackendExampleSpec.md#reference-node-controller)

For interactive HTML, call `controller.call('exportCapture', {})` on a source advertising `exportCapture`. Pass the result to the report writer and supply the current view separately as `options.state`. [Full capture contract](../../../InterfaceSpec.md#create-and-reopen-an-interactive-html-report)

### ctrace CSV

Use `{kind:'ctrace-csv', path, clockHz}`. The eight columns are `cycles,stream,type,index,value,pc,address,note`. Files can use `source` as the fourth column. Both quoted fields and a UTF-8 BOM are accepted. Original rows and the input CSV remain accessible through the controller's `originalRecords` and `originalCsv` methods.

The owner supplies the trace clock frequency in Hz. Source cycle integers are parsed before conversion to a relative binary64 nanosecond time. By default the first timed event establishes zero. Set `originCycles` (an exact decimal string) and `originTime` (nanoseconds) to align a capture to a known reference. Samples retain signed 64-bit cycles in cursor and viewport data. Untimed rows remain available in the original records. The optional `fields` dictionary is keyed by `JSON.stringify([stream,type,index])` and accepts `type` (u8/i8, u16/i16, u32/i32 or f32), `label`, `unit`, `scale` and `offset`.

### ctrace live

Use `{kind:'ctrace-live', host, port, clockHz}` with an existing `ctrace.events.v1` decoded TCP endpoint. The defaults are `127.0.0.1` and port 4555. The adapter makes separate subscriptions for DWT, exception, context state, overflow and terminal data. It waits for the matching acknowledgement on each connection. An established subscription reconnects without replay, and its first new observation receives a timing warning. The integrating extension owns the decoder process.

The worker retains incoming records while a view is frozen. Resume publishes the accumulated observations. For bounded acquisitions, `maxLiveRecords` specifies a retention target. The worker prunes in batches after the retained count exceeds that target by one eighth. Omitting this option retains the capture in memory for the worker's lifetime.

### Eclipse Trace Compass

Use `{kind:'tsp', url, experimentId}`. The URL includes the server's TSP API prefix. The adapter queries an existing indexed experiment and chooses the first available one when the ID is omitted. It supports TREE_TIME_XY, TIME_GRAPH and TABLE outputs with a numeric Timestamp ns column. Table queries are paginated. Epoch nanoseconds stay integral during requests and origin subtraction. The GUI receives nanoseconds relative to the experiment start.

XY values, extrema and navigation reflect the observations returned by the provider for its requested time range and sampling density. Result metadata identifies that precision as `provider-sampled`. Provider state intervals and table event timestamps carry their supplied positions. Unsupported output families are skipped and individual provider failures appear in catalogue diagnostics.

### ULINKplus current

Use `{kind:'ulinkplus', samples}`, `{kind:'ulinkplus', path}` for a JSON array, or `controller.call('appendMeasurements',{samples})` for a hardware owner's acquired batches. Each sample provides an ordered wall-clock `time` in nanoseconds and calibrated `current` in amperes. `voltage` in volts and `coreClock` in Hz are optional. The hardware owner supplies the USB acquisition, hardware calibration and the source of the timestamps.

`currentRange:{min,max}` enables instrument range markings. The default live display filter uses 160 kHz bins. Select 80, 40, 20 or 5 kHz through `setFilter`. While running, bins average acquired samples. Freeze pins the sample count and recomputes the bins by integrating the held observations over time. New samples become visible on resume. A software zero adjustment is available on the current channel. Interval statistics integrate the calibrated current over the requested time range and report charge in coulombs.
