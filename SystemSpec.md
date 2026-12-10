# CMSIS Timeline UI system specification

CMSIS Timeline UI displays time-aligned signals from a host-selected source. The `cmsis-timeline-ui` package provides the browser GUI. The desktop extension and offline report in this repository show how a host can use the same GUI and protocol with different backends.

<a id="specification"></a>

## System architecture

```mermaid
flowchart TB
    accTitle: CMSIS Timeline UI runtime architecture
    accDescr: Each desktop view exchanges requests and replies with a backend worker over a loopback WebSocket. An HTML report uses the same viewer with a browser worker and embedded capture data.
    subgraph desktop["VS Code desktop"]
        controller["Backend controller"]
        source["Recording, live stream or instrument"]
        worker["Backend worker thread<br/>Source adapter, index and reduction"]
        controller -->|starts| worker
        source -->|source data| worker
    end
    subgraph report["Self-contained HTML report"]
        capture["Embedded capture"]
        browser["Browser worker"]
        capture --> browser
    end
    gui["One GUI instance per view<br/>Controller and viewport cache"]
    rows["Sidebar tree and timeline renderers"]
    controller -->|opens and binds views| gui
    worker <-->|loopback WebSocket| gui
    browser <-->|worker messages| gui
    gui -->|draw visible rows| rows
```

### Controller and backend sessions

The source adapter owns access, clock conversion and reduction. The worker encodes results. A worker may serve multiple sources and bindings. Each view owns its assignment, session, navigation, cursors, layout and pending requests. Key work by source and session. Closing or reassigning a binding retires only its work. Release a shared source after its last binding closes.

## Implementation sequence

| Stage | Contract and check |
| --- | --- |
| Bind a source | Open a binding, register a view and publish its assignment. [Minimal XY exchange](InterfaceSpec.md#minimal-xy-backend-profile) |
| Serve data | Implement Fit, cursor, inspection, XY reduction, binary replies and cancellation. [Backend protocol](InterfaceSpec.md#protocol-reference) |
| Mount the GUI | Build the sidebar and timeline from the catalogue. Request visible lanes. Verify step pixels, independent replies and shared ranges. [Drawing fixture](GuiSpec.md#two-trace-drawing-example) |
| Integrate a host | Supply transport, a fresh binding on restoration and native actions as needed. [Mount](GuiSpec.md#mounting-the-browser-viewer) · [Session events](InterfaceSpec.md#session-ui-events) |
| Extend or export | Advertise optional operations, formats and analysis inputs. Reopen full captures offline. [Registration](InterfaceSpec.md#graph-format-registration) · [Capture](InterfaceSpec.md#create-and-reopen-an-interactive-html-report) · [Backend examples](BackendExampleSpec.md#reconstruction-sequence) |

### Shared viewer objects

Desktop, detached and offline windows share the [presentation API](GuiSpec.md#application-and-gui-classes), renderers and viewport decoder. Each host supplies transport and native actions.

Check the page position of shared grid ticks across the ruler and lanes. Independently check that a rasterized slot start and a signal in the same source column align after zoom. [Slot projection fixture and grid measurements](SdsTimelineRendering.md)

## Verification

### Integration checks

- **Source independence.** Fit, zoom, inspect and draw an in-memory scalar with opaque IDs, no file, original ticks, block count or media.
- **Isolation and input.** Open two bindings on one worker. Reassign a group during a request, close one panel and inspect the other. Send pointer/wheel input followed by export. Verify the worker receives input and the export reflects the new interval, with zero VS Code webview messages. Separate hosts allocate separate endpoints.
- **Rendering.** Delay one trace while navigating. Other lanes redraw immediately. Check ruler alignment, full-width headings, visible-lane requests, transitions outside the viewport and late replies. Exercise graph-first, range-first and empty results across scopes/revisions, overlapping ranges and an edge-crossing media gap.
- **Lane boundaries.** At fractional display scales, move the cursor across stacked lanes and check the old positions. Paint past one lane's bottom edge and compare the separator and lower lane with their previous pixels. [Webview check](SdsTimelineRendering.md#cursor-trails-at-lane-boundaries)
- **Viewport recovery.** Refuse one send and fail one visible audio read in separate runs. Verify that the fine raster replaces the cached one without further input and that persistent read failures stop after one retry. [Recovery checks](SdsTimelineRendering.md#recovering-the-fine-raster)
- **Offline parity.** Export while zoomed with a hidden stream, then disconnect. Reopen, enable the stream, Fit, inspect, seek through an audio gap, open a frame, render a custom view and follow a measurement link. Compare desktop and report at the same revision.
- **Audio Info lane.** Open a speech recording and its exported report. Verify that both show the same word intervals and pauses. In each view, select a time slot narrower than one display column and step to the next slot. The marker must land on the same block start in both views, and the background must follow the selected slot across its group. [Speech prompts](BackendExampleSpec.md#sds-speech-prompts) · [Time-slot selection](GuiSpec.md#time-slot-selection)

[GUI acceptance](GuiSpec.md#gui-acceptance) · [Interface acceptance](InterfaceSpec.md#interface-acceptance) · [Demo checks](BackendExampleSpec.md#demo-acceptance)

### Open questions

Cross-device anchors and automatic drift correction for independent clocks remain open. [Open GUI decisions](GuiSpec.md#gui-open-questions) · [Open data contracts](InterfaceSpec.md#interface-open-questions)
