# SDS timeline rendering observations

The SDS extension screenshot shows mono PCM16 at 16 kHz, a 320-byte audio block, a zoom level of 10 ms per division and several scalar lanes. The checks below use the shared viewer with synthetic SDS data. The extension build and recording used for the screenshot have yet to be verified.

| Observation | Evidence from the shared viewer | How to distinguish the causes |
| --- | --- | --- |
| Vertical lines appear offset when zoomed | Grid-line positions matched across lanes in the browser measurements below. A separate one-column error in the slot outline was reproduced and corrected. | In the extension, follow one labelled ruler tick vertically across lanes, then compare a slot start with a sample in its source column. |
| Audio steps appear to overshoot while zoom data is pending | The reported frame shows a magnified, cached raster. Each old column retains its minimum, maximum and exit value until the finer XY block arrives. | Delay the matching audio reply and compare the cached block's column duration and painted pixels before and after releasing it. See the [audio zoom check](#audio-zoom-while-a-reply-is-pending). |
| A slot number is wanted inside each box | Inspection supplies the original SDS block tick. The slot range packet supplies two columns and a type. | The [slot label check](#slot-labels-in-the-info-row) traces one block through both paths and proposes how to label its box. |
| Red dots accumulate at lane bottoms during pointer movement | Rounding the clear height down reproduced the dots. Clearing the full bitmap removed them in the same test. | Use the [cursor trail check](#cursor-trails-at-lane-boundaries) to compare the old cursor pixels, the separator and the next lane in the affected build. |

## Slot projection correction

Use the same viewport and source origin of 217,700,000,000 ns and a column duration of 10,000,000 / 135 ns. Supply a slot covering columns `[13, 26)` and an XY point at column 13. The previous renderer added the raster offset to the absolute timestamp before subtracting the view origin. Rounding moved the left edge from column 13 to 12 and the last outlined column from 25 to 26.

The renderer now projects the difference between the two time origins and the source column separately. The regression test checks both edges, a point slot and the corresponding XY columns on current and cached rasters, including a fractional pan. In the built browser report the measured slot start and signal flank moved from columns 12 and 13 to columns 13 and 13. [Renderer regression tests](packages/viewer-ui/test/viewer.test.js)

## Time grid alignment

The ruler computes the ticks once per paint and each lane draws the same tick columns. To check for a layout offset as well, compare the **page position** of a painted tick in the ruler, both stream Info lanes, the audio waveform and a scalar XY lane. Sample away from slot edges and waveform strokes so their pixels do not mask the grid line.

In the built HTML report, 41 unobscured ticks across two viewport settings had identical horizontal positions on all five canvases. The check used 100% and 200% device scales with a top ruler and 125% with a bottom ruler. Each scale included a 100 ms window and a panned, zoomed window of about 52 ms. The reported grid alignment in the official extension remains open pending the same comparison on its build.

## Audio zoom while a reply is pending

Zoom schedules a paint and requests a viewport with the new time per pixel. The GUI reprojects the last available XY block immediately. The block contains extrema and the final value per occupied source column. Individual sample times inside that column are lost in reduction. In Steps mode the extrema appear at the projected column and the final value is held until the next column. The matching XY reply replaces the cached block and schedules another paint.

In the built viewer, zoom an alternating 16 kHz PCM signal from 250 µs to 31.25 µs per pixel. Hold the new audio reply while allowing the GUI to repaint. In the first 16 canvas columns the signal crosses the middle row at columns 0 and 8. Release the reply. The crossings then appear at 2, 4, 6, 8, 10, 12 and 14, matching the 62.5 µs sample spacing. A persistent coarse pattern warrants checking which viewport was requested, delivered and painted in the affected build.

### When the coarse waveform persists

A browser check dispatched 32 wheel events in four bursts and delayed the audio replies. The GUI issued four viewport requests, cancelled the first three and painted the final raster. Delivering older replies afterward preserved the final raster.

| Condition exercised in the shared viewer | Outcome before recovery |
| --- | --- |
| Three data notifications arrive at a fixed zoom before the pending audio reply is applied. | Each notification forces a fresh request and supersedes its predecessor. The old raster remains visible until an active reply arrives. This can continue while updates outpace the audio replies. |
| The final audio target returns `viewportError` with `readFailed`. | The GUI shows the error and retains its previous block. An ordinary layout refresh at the same revision skips the signal because its request ID is still active. A forced refresh fetches the fine raster. |
| The viewer's send helper reports `false` on the final viewport send. | The GUI has already recorded the request as active and ignores the send result. The request remains pending. An ordinary refresh sends no replacement. A forced refresh on a working transport recovers. |

These are controlled cases. To distinguish them in an extension trace, follow the last zoom's audio signal through the outgoing viewport, any cancellations or data notifications, and the incoming XY block or target error. Compare `requestId`, `viewportRevision`, the request-local `traceId` and the raster `t0,dt` with the block actually drawn. A silent missing reply has no automatic viewport timeout.

### Recovering the fine raster

If a viewport send fails, release the unsent request and its routes. When the transport can send again, build a request from the latest visible lanes, time window and scale. Preserve drawable blocks throughout. Closing a session or disposing the viewer retires its recovery work.

For an explicit `readFailed` on a current target, make one automatic retry with a fresh request ID. A request-wide error applies to its unfinished targets. Include any graphs and scopes needed for a consistent shared scale or range overlay. Keep independent successful targets drawable. Ignore duplicate and superseded errors. Permanent errors and a second read failure end automatic read recovery for that refresh.

To check recovery, zoom once and refuse the outgoing send or fail the audio read once. The fine waveform must appear without another gesture. Repeat with a second zoom before recovery and verify the final raster. With repeated read errors, verify the retry limit. Data notifications that repeatedly supersede slow reads remain a separate case.

The built browser report recovered from a single send refusal at 31.25 µs per pixel and a single audio read failure at 62.5 µs per pixel. Each case took two viewport sends. Only the audio signal and its required range scope were requested again after the read failure. Two consecutive read failures retained the previous waveform and reported the terminal error after the second attempt.

## Slot labels in the Info row

The SDS test backend reads the original unsigned 32-bit tick from the first four bytes of each block header and retains it when mapping the block to timeline time. In the audio fixture, both `inspect` and `cursor` returned tick `217700700`, and the exported block carried the same value. The `timeSlot` lookup returned the interval `[217700700000, 217710700000)` ns. At 100 µs per column, the decoded viewport record for that interval contained only `{x:7, end:107, what:23}`. The viewer currently has the tick for the inspected block in its status bar.

**Proposed integration.** Bind a second kind of timed content to the existing Info row using an `infoOnly` Slices signal, as the speech example already does for words. The backend would supply the visible block's decimal tick as text and use the same projected bounds as its slot range. For example, the block above would supply `{x:7, x2:107, text:"217700700"}`. Keep the original tick for exports and comparisons, including zero and ticks after counter wrap.

The generic renderer could draw the tick as a text-only overlay. This uses the existing viewport item transport and five-byte range format and requires no lookup per box.

### Placement and clipping

The spoken word and the timeslot number share the Info row. Two layouts are under consideration.

- In a single line, show both labels when they fit. If their text overlaps, one option is to give the word priority.
- With enough row height, stack the labels. Place the word on the upper line and anchor the timeslot number in the lower-left corner of its box, with padding inside the outline.

Both layouts need a generic clipping mechanism for box overlays. Before painting an overlay, clip to the intersection of its box interior and the visible lane. The start of the next box is an exclusive right limit. Restore the clip after each overlay so the next box can draw independently. For a spoken word spanning several slots, its interval shading still covers its duration. A text overlay anchored in one box uses that box's clip.

Show a timeslot number only when all its digits fit. Omit it for point slots and for multiple blocks projected to the same box. To verify clipping independently of the fit check, draw a long word in the first of two adjacent boxes. Check that the second box keeps its outline and label when zooming or panning either box partly out of view.

## Cursor trails at lane boundaries

Open a Moonshine recording with AudioIn and the eight ModelOut signals in the example extension. Move the pointer horizontally through 24 positions, then park it beyond those columns. Compare the lane bottoms with a screenshot taken before the sweep. Capture a frame at the first position to verify that the cursor actually reached each lane's bottom edge. Read the canvas pixels after taking the screenshots.

In a GPU-enabled VS Code webview on macOS, the regular viewer passed this check across eight combinations of window zoom (100–200%), lane height and scroll position. Across 32 visible lane boundaries, the screenshot pixels at the previous positions matched the baseline after the sweep.

As a positive control at 125%, round the transformed height of each clear operation down to whole device pixels in the test webview. With the previous code, a 75 CSS-pixel lane had a 94-pixel bitmap and this cleared 93 rows. All four visible lanes retained red pixels at all 24 previous cursor positions, also visible as a dotted line in the screenshot. The original extension build still needs a direct measurement to confirm its cause.

The shared viewer now clears the actual bitmap width and height under the identity transform before restoring the display scale for drawing. Each lane owns its canvas and its plot cell clips overflow. Repeating the rounding control cleared all 24 previous positions in all eight visible ModelOut lanes. To check isolation, a test renderer painted a rectangle starting 6 CSS pixels above its lane bottom and extending 30 CSS pixels below it. At 125%, 150% and 175%, the fill reached the upper lane's edge. The separator and the lower lane matched the baseline in the screenshot, and the lower canvas bitmap was identical. [Canvas regression test](packages/viewer-ui/test/viewer-objects.test.js)

[Timeline grid](GuiSpec.md#timeline-time-grid) · [XY drawing](GuiSpec.md#drawing-and-cache) · [SDS slot display](GuiSpec.md#sds-time-slot-display) · [Range packet](InterfaceSpec.md#common-timeline-range-packet) · [SDS block timing](BackendExampleSpec.md#sds-time-slot-boxes)
