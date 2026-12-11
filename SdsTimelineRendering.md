# SDS timeline rendering

The rendering and navigation corrections are implemented in the shared viewer. The layout for inline timeslot numbers is open. Verification used the HTML report and the VS Code example extension on macOS. The build used for the reported screenshot still needs a direct comparison.

## Time grid alignment

The ruler and all lanes share the same tick columns. In the HTML report, 41 ticks aligned across five canvases at display scales of 100%, 125% and 200%. [Timeline grid](GuiSpec.md#timeline-time-grid)

In the Moonshine report, a vertical wheel event at the intersection of a grid line and a row resize handle scrolled the signal list by 55 px. The handler now uses the ruler bounds even over a resize handle or the timeline side of the sidebar divider. The same gesture zooms around the pointer there and scrolls the signal rows in the sidebar. [Wheel navigation](GuiSpec.md#gui-layout)

### Slot projection correction

At a late time origin, rounding could move a slot edge one pixel away from its signal. The renderer now subtracts the viewport origin before projecting the source column. A slot covering columns `[13, 26)` starts at column 13 alongside its XY sample. The regression test also checks the right edge, point slots and fractional pans with a cached raster. [Projection tests](packages/viewer-ui/test/viewer.test.js)

## Audio zoom while a reply is pending

An aggregate supplies its minimum, maximum and exit value, with no timestamps for the extrema. While waiting for finer data, Steps draws a subdued line and labels the lane **Zoom preview**. For incoming value 2 and `(min,max,next) = (10,14,3)`, both extrema lie above both exits. Across 24 pixels the shortest path visits `2 → 10 → 14 → 3` at offsets 0, 8, 12 and 23. The peak height comes from the source. Its position is estimated. A browser check with alternating 16 kHz audio confirmed that releasing the fine reply replaces the preview with steps at the 62.5 µs sample spacing. [Drawing rules](GuiSpec.md#drawing-and-cache) · [Zoom preview tests](packages/viewer-ui/test/xy-steps.test.js)

Verified in the Moonshine recording with **AudioIn** and **ModelOut**. After the waveform loads, select **Pause Viewport Updates** beside **Zoom to Fit** and zoom in. The **Zoom preview** label stays visible on the enlarged waveform. **Resume Viewport Updates** loads finer samples for the same interval. The label disappears when they arrive.

The SDS demo backend declares `"pauseUpdates": {"enabled": true, "visible": true}` under `toolbar` in its registration catalogue. Without an opt-in the button is absent from the toolbar and **…**. The pause applies to one panel. It cancels outstanding viewport requests, ignores late replies and keeps the last graphs and slot ranges for zooming and panning. Resuming requests the current interval and visible lanes once. [Toolbar configuration](InterfaceSpec.md#toolbar-configuration) · [Pause and resume tests](packages/viewer-ui/test/signal-lanes.test.js)

### Recovering the fine raster

| Failure | Viewer behavior |
| --- | --- |
| The transport refuses a viewport send or throws. | Release the unsent request and retry with the latest visible lanes, time window and scale. |
| A current target reports `readFailed`. | Retry the affected data and its required overlays or shared scale once. A request-wide error applies to unfinished targets. Keep the last drawable data visible. A permanent error or second read failure ends the retry. |

Both recoveries were verified without another zoom gesture. [Recovery tests](packages/viewer-ui/test/signal-lanes.test.js)

### When the coarse waveform persists

Trace the final `requestId`, `viewportRevision` and `traceId` through to the displayed raster. A silent missing reply has no timeout. Repeated data notifications can still supersede a slow read.

## Cursor trails at lane boundaries

At 125% scale, a 75 CSS-pixel lane has a 94-row bitmap. Forcing the clear operation to round down to 93 rows reproduced the red dots. The viewer now clears the full bitmap in device pixels before drawing in CSS coordinates. Under the same rounding control, all 24 former cursor positions cleared across eight ModelOut lanes.

A test renderer also painted 30 CSS pixels past its lower edge. At 125%, 150% and 175%, the separator and the lane below remained pixel-identical to the baseline. [Bitmap regression test](packages/viewer-ui/test/viewer-objects.test.js)

## Slot labels in the Info row

The SDS block header supplies the original unsigned 32-bit tick. Inspection, cursor reads and capture exports preserve it. The status bar shows the inspected tick. A `timeSlot` lookup returns the time interval. Each viewport range carries only its column bounds and type.

**Proposed transport.** Bind an `infoOnly` Slices signal to the existing Info row, as for spoken words. A block with tick `217700700` projected to columns `[7, 107)` would supply `{x:7, x2:107, text:"217700700"}` through the existing item transport. Preserve tick zero and the original value after counter wrap. [SDS slot display](GuiSpec.md#sds-time-slot-display) · [Range format](InterfaceSpec.md#common-timeline-range-packet)

### Placement and clipping

| Layout option | Placement |
| --- | --- |
| Single line | Show the word and number side by side when both fit. Give the word priority on overlap. |
| Stacked | Put the word on the upper line and the number in the lower-left corner of the box. |

For either option, clip each text overlay to the visible box interior, ending before the next box. Restore the clip for the next overlay. Show the number only when one block owns the box and all digits fit. Skip point slots. Word shading spans the full word interval. Verify with a long word beside a labelled box while panning and zooming.
