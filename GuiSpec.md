# CMSIS Timeline UI browser API and GUI behavior

Mount the timeline in a browser, desktop webview or offline report. Start with the [host API](#host-and-viewer-api), then [interaction](#gui-layout), [graph rendering](#graph-types) and [acceptance cases](#gui-acceptance). The [SDS Viewer profile](#sds-viewer-profile) defines the reference extension’s controls.

## Host and viewer API

### Mounting the browser viewer

Mount into an element with a defined height. In a bundle, import the package and styles. In a webview, load `cmsis-timeline-ui/assets/viewer.js` as a script for global `ViewerUI` and load the two stylesheets separately. Serve `codicon.ttf` beside `codicon.css`. [Build and install](README.md#build-and-install-the-npm-package) · [Package assets](packages/viewer-ui/README.md)

```js
import ViewerUI from 'cmsis-timeline-ui';
import 'cmsis-timeline-ui/assets/viewer.css';
import 'cmsis-timeline-ui/assets/codicons/codicon.css';

export function mountTimeline(element, binding) {
  const viewer = ViewerUI.mount(element, {
    endpoint: binding.url,
    sourceId: binding.sourceId,
    token: binding.token,
  });
  return () => viewer.dispose();
}
```

Dispose before reusing the element. To restore a panel, open a fresh binding and mount with saved `viewState`. [Desktop registration](InterfaceSpec.md#desktop-binding-and-control-messages)

### Block recording layout

Set `blockLayout: true`, `rulerPosition: 'top'`, `zoomAnchor: 'center'`,
`fitScope: 'displayed'` and `statusBar: false` for a fixed zoom and block
navigation toolbar. Block times are in seconds. Supply stream `tickFrequency`
and inspection `timeslot`, one-based `blockNumber`, `blockCount` and `size`.
The marker selects the block and its image. The pointer has a separate readout.
Timed info-only slices are text annotations independent of block boundaries.

Pass `presentation` at mount or call `viewer.setPresentation(presentation)`.
Its optional `global` lane and each `streams[id].lane` contain a `tags` array
of `{tick, end?, value, className?, labels?}` with an exclusive end tick.
An empty array retains the lane. Stream entries contain `name`, `member`,
`visible` and `hidden` (field names). Set `configurable` for membership actions.
The optional `onBlockAction(event)` callback receives `membership`, `visibility`,
`createTags`, `warning`, `openFrame` and `frame` events. A host resolves stream
IDs to its own files and authorizes edits. Pass the stream ID to
`viewer.closeFrame(id)` when the external frame window closes.

### Host options

Settings apply within the assignment. Saved choices override catalogue `hidden` and the initial range.

| Host option | Values and defaults |
| --- | --- |
| `availableActions`, `visibleActions` | Toolbar action ID arrays. By default all applicable actions are available and `in,out,fit,end` are visible. `availableActions` limits either visible list. |
| `rulerPosition`, `zoomAnchor`, `fitScope` | `top` or `bottom` (default). `marker` (default, center if offscreen) or `center`. `all` (default) omits stream IDs on Fit, `displayed` sends selected IDs. |
| `minimumSidebarWidth`, `statusBar`, `viewState` | Sidebar minimum defaults to 80 CSS px (override ≥ 20). Status bar defaults visible. [Saved state](InterfaceSpec.md#presentation-state) |
| `waveformRows` | Optional array of signal IDs for [dedicated waveform rows](#dedicated-waveform-rows). Defaults to an empty array. |
| `infoLanes` | Optional array of local [InfoLane definitions](#infolane). |
| `transport` | Optional WebSocket-like object or zero-argument factory in place of `endpoint`. Settable `binaryType='arraybuffer'`, `onopen,onmessage,onclose,onerror`, `readyState`, `send(jsonText)`, `close()`. Register on open or immediately if already open (state 1). Deliver JSON text, decoded control objects or binary ArrayBuffers as `event.data`. A successful send may return `undefined`, as on a WebSocket. A transport may return `false` or throw to report a refused send. |
| `hostEvents,onAction,onReady,focused,readOnly` | Desktop `hostEvents:true` routes shell actions/state through the worker. Browser `onAction(message)` handles synchronous actions such as popups. `onReady(view)` runs after the first catalogue on each registration, including reconnects. A focused presentation uses `{id,inputs,title?}`. `readOnly:true` restricts profile editing controls. |

Generic toolbar IDs are `streams`, `in`, `out`, `fit`, `end`, `prev`, `next`, `prevEdge`, `nextEdge`, `snap`, `marker`, `cursor`, `labels`, `guides`, `center`, `freeze` and `export`.

### Application and GUI classes

- The viewer, toolbar, status bar, groups, entries, ruler, lanes and renderer presentations derive from `ViewerUI.ViewerObject`. Read-only `GetApiVersion(): number` returns unsigned `0x0100` for v1.0 (major bits 15–8, minor 7–0). `ViewerUI.GetApiVersion()` works before mount. DOM/canvas retain native APIs. Wire, codec and custom-view versions are independent.
- Each object has an owning viewer and an ID stable within its group and role. Retire rebuilt row objects. Retain renderers while presentation and type match. Disposal is idempotent and releases listeners, observers, renderers and session. Remount and detached viewers follow the same lifecycle.
- Public integration uses catalogue/presentation IDs, mount options and registered callbacks. DOM, CSS classes, row collections and transient fields are internal. Version and lifecycle calls are local.

### Renderer registration

Before mount the host calls `ViewerUI.registerRenderer(name, Renderer, decoder)` for the advertised format. The GUI constructs `new Renderer(viewer, signalId)` and calls `draw(ctx, block, width, height, palette, lane)` in a saved 2D context with CSS dimensions and the owning lane. Subclasses of `ViewerUI.TimelineRenderer` inherit version and lifecycle. For other classes the GUI wraps the renderer, forwards `draw` and calls its optional `dispose()` on retirement.

`decoder({view,offset,size,request,trace,block})` returns properties merged into the common block. `view` covers the whole message (DataView), `offset` the payload offset in bytes, `size` the full block length. Request and trace are validated. [Block header](InterfaceSpec.md#common-graph-block-header)

### Custom view API

`ViewerUI.registerView(definition)` returns a disposable registration. Desktop/report modules receive it as script-local `registerView`. Supply `version:1`, stable unique `id`, `label`, `placement:"signal"|"group"`, the callbacks below and optional integer `spacing` (8–512 CSS px, default 32). [Type declarations](packages/viewer-ui/custom-view.d.ts)

| Callback | Contract |
| --- | --- |
| `match({stream,signals,signal?,allSignals})` | Return 1–8 distinct assigned signal IDs in input order or `undefined`. Include an input from this stream. `signals` are eligible in-stream inputs, `allSignals` spans the assignment. Supply `label:""` to the callback when the catalogue omits the channel label. For signal placement the first ID is the target. Recompute on catalogue changes. |
| `draw({ctx,block,width,height,marker,floating,units,palette,toX})` | Draw synchronously into the saved 2D context. Tuples in `block.items` and units follow input order. An item may carry its original sample `time`. Place tuples at `toX(block.t0 + x × block.dt)` on current or cached rasters. A focused view can receive `block.cursorSample`. The GUI handles clipping, range overlays, cursors, redraw and worker requests. |

Identify/cache presentations separately by definition ID, parent and ordered inputs. Accept JS or erasable TS where supported. Bundle imports and precompile transformations. Include registered scripts in reports.

## GUI behavior

### Presentation objects

Select across panes and input devices by stable stream, signal and presentation IDs. On catalogue replacement, retain matching state, fetch newly visible lanes and retire removed ones. Sidebar entries offer selection, scale or playback as applicable. A lane owns its canvas, height, hit bounds, ranges, renderers and cursors. A media lane may contain multiple channels.

Each group has a full-width heading, separator and toggle. Collapse hides both panes and descendants. Expand restores order, choices and nested expansion by group ID. Request visible data-bearing lanes only, except for [shared comparison scales](#recording-comparison).

### InfoLane

An `InfoLane` is a compact row with a sidebar label and a right-hand cell aligned to the time ruler. Its container sets the same height on both sides, using the group heading height by default. The cell can show fixed text, timed content or both. Use a `TimelineLane` for timed content, with the shared grid, cursor and timeline gestures. Fixed text stays in place during pan and zoom and passes pointer input through to the timeline.

Give each row a stable presentation ID and bind its content independently of its placement. A timed InfoLane can combine catalogue signal renderers and bound range scopes. A scope binding can select which range types to draw. Render signals marked `infoOnly:true` in their bound InfoLanes. Exclude them from channel lists, selectable fields, value readouts and the global Data tags row. [Viewport data](InterfaceSpec.md#viewport-request)

Use the same ordering operations for InfoLanes and other rows in the viewer body or a group's content. `add(row)` appends a row. `insert(row, {before: siblingId})` or `insert(row, {after: siblingId})` places it relative to a sibling's stable presentation ID. Both operations place the sidebar and timeline cells together. Resolve anchors within the chosen container and reject unknown anchors or duplicate row IDs. Keep logical positions across filtering, collapse and row rebuilds.

A group's first child follows its heading. In the default XY layout, the [split signal list and waveform area](#xygraph-group-layout) is one item in the group order. In the SDS profile, the [Data tags lane](#data-tags) retains its position below the ruler.

Materialize source-declared InfoLanes first in the expanded group, in catalogue scope order. Follow the range binding in the source declaration. [Source catalogue](InterfaceSpec.md#source-catalogue-and-view-configuration)

The host may supply `infoLanes` at mount or in an HTML report's viewer options. For a new row, supply `id,label`, an optional `groupId`, and at most one of `before,after`. Supply optional `text` for a fixed caption and optional arrays `signalIds,rangeScopeIds,rangeTypes` for timed content. Apply `rangeTypes` to directly bound scopes and to scopes inherited from bound signals. Omit it to allow all range types from those scopes, including time slots. Insert these rows in definition order after building the standard rows. A top-level anchor can use a group ID. Within a group, anchors include `xy` for the split XY area, `content` for media, `signal:<id>` for an individual signal row and `view:<id>` for a derived row. A configured lane waits for its group and anchor to be present.

To add content to a source-declared row, match its `groupId` and `id`, supply `text` or a nonempty `signalIds` list or both, and omit placement anchors, `rangeScopeIds` and `rangeTypes`. Use the source's label, placement and range binding. Host text takes precedence over source text when supplied. Draw each assigned signal from the combined lists once in the same row.

### Responsive window

Keep each trace’s last drawable points, ranges and decoded crops, including offscreen. Reproject immediately on pan, zoom or resize. Replace traces independently when matching results are drawable. Allow coarse steps and partial crops while loading.

During zoom-in, a cached Min/Max/Next aggregate can span several display columns. In Steps mode, connect its estimated extrema with straight segments inside that source column. Single values retain their steps and Discrete retains its per-column extrema. Draw magnified cached traces at 65% signal opacity, keep warning colours at full strength and show **Zoom preview** once at the lower right of the lane. Restore each trace's normal appearance on its matching reply. Hide the label when the lane shows no magnified cached data. [Audio zoom check](SdsTimelineRendering.md#audio-zoom-while-a-reply-is-pending)

Recover the latest visible raster after an unsuccessful send. Retry a transient viewport read failure once and preserve each lane's last drawable block while waiting. [Recovery checks](SdsTimelineRendering.md#recovering-the-fine-raster)

After idle, dispatch the first viewport request by the end of the input task. During navigation, send the latest pending viewport on the first animation frame at least 16 ms after the last dispatch, even under timer throttling. Draw from cache at display refresh rate. [Reply matching](InterfaceSpec.md#delivery-and-failures)

### GUI layout

Place the toolbar above the sidebar and timeline. Start the sidebar at about ⅛ of the window width. Allow dragging its divider and lane heights. Use taller waveform lanes and compact event rows. Align every timeline cell with the ruler, including empty cells and headings. Highlight the selected entry and lane together. Keep names beside readings. [Host options](#host-options)

| Input | Behavior |
| --- | --- |
| Primary click | Place the green marker at the clicked time, including on the ruler and in blank filmstrip space. A hit on a time slot in its InfoLane places the marker at the slot start. A click during Play seeks the active stream. [Time-slot selection](#time-slot-selection) |
| Primary drag | Capture initial ruler bounds, start and span. After 3 CSS px, lock mouse or touch to the dominant axis. Horizontal movement `dx` pans to `start − dx × span / rulerWidth`. Vertical mouse movement scrolls rows. |
| Secondary drag | After more than 3 CSS px horizontally, shade the ordered interval across ruler and lanes. Clamp endpoints to the captured viewport. Release fits a nonempty interval. Escape, capture loss or pointer cancellation clears it. A stationary right-click on the timeline preserves the marker and viewport. |
| Wheel | Anchor zoom at pointer fraction `f = (clientX − rulerLeft) / rulerWidth`. For new span `S′`, use `start′ = start + f × (S − S′)`. Shift-wheel pans by `d × S / rulerWidth` using the dominant delta. Predominantly horizontal wheel input also pans unless Ctrl is held. |
| Video gestures | A sidebar preview click opens the player. A primary double-click inside a painted filmstrip crop opens its frame. Use the originating lane and frame time for hit testing. |

Route wheel input by the pointer's horizontal position. Across the ruler width, grid lines, row resize handles and the timeline side of the sidebar divider all use timeline navigation. Only wheel input over the sidebar scrolls signal rows vertically. Dragging a resize handle still resizes its row or column.

Convert wheel deltas to CSS pixels using factors 1 (pixel), 16 (line) or ruler width (page). For zoom, `d = clamp(deltaYInPixels, −250, 250)` and `S′ = S × exp(g × d)`. Use `g = 0.0045` for Ctrl zoom or pixel input up to 12 px, `0.003` for line/page or ordinary pixel input of at least 40 px. Interpolate linearly by absolute pixel delta between 12 and 40.

### GUI interaction

#### Rows, navigation and cursors

- **Tree.** Indent nested groups. Click or use Up/Down to select. Drag within a parent to reorder. Support removing signals and adding eligible debugger watches. Rows have no pin action.
- **Navigation.** Open from the host toolbar or analysis menu. Offer center on marker, latest data and supported freeze/resume. Generic zoom and Fit use the [mount defaults](#host-options). Mark program start/stop in blue.
- **Cursors.** Green is the fixed marker, red the pointer. Green stays visible when they coincide. Toggle lines, guides and labels. Show the pointer value and delta from the marker. Snap via toggle or Shift.

Open the general context menu on a **sidebar** secondary click. Target the clicked signal, group or background. A primary pointer press outside the menu dismisses it, including a press in the sidebar cell that opened it. Let the clicked control handle the gesture. A toolbar menu button toggles its own menu.

| Action | Effect |
| --- | --- |
| Reset to defaults | Reset target scales, modes, heights, order and time-slot overlay choices, and hide optional child views. On the background also restore default layers, toolbar, guides, divider and Fit. Preserve recording data and tags. |
| Open in Separate Window | Bind the selected signal or derived presentation and required inputs. Copy interval, marker and layers. Subsequent changes are window-local. Reports open a self-contained browser window. |
| Show Spectrogram / Show *view name* | Insert/remove the lane from the signal or group context menu. Offer group views on their input signals as well. Derived lanes resize and detach. Group presentations can also collapse. |
| Time-slot boxes | Toggle the time-slot overlay for the selected audio, video or graph lane. Each overlay starts off. |

Offer **Time-slot boxes** in the sidebar context menu of a signal lane that references a scope with `blockTimeSlots:true` or has cached time-slot ranges. Advertised support is sufficient before the first range arrives. A group menu lists each eligible lane separately when it contains several. Persist the choices by lane ID. The time-slot InfoLane and its selection operate independently of these overlays.

The toolbar controls the marker, pointer, horizontal guide and value labels. Horizontal guides and optional derived lanes default off. The time grid and other range overlays follow their saved settings and default on. Keep applicable scale and export actions.

Persist presentation selection and layer overrides per view, including exported HTML. [State keys](InterfaceSpec.md#presentation-state)

#### Time-slot selection

Slot selection requires a group InfoLane with exactly one directly bound range scope. An explicit `rangeTypes` filter must include `0x17`. With the filter omitted, the scope must declare `blockTimeSlots:true`. Select the lane by its sidebar label, with Up/Down or by clicking its timeline. Slot highlighting starts off in all groups in a new viewer session.

Clicking a slot in an InfoLane moves the green marker to its start and shades that slot across the group's timeline lanes. Clicking any position in the same selected slot switches the shading off. Clicking a different slot in that lane moves the shading to it. Identify the slot by scope and start time. Resolve hits and adjacent starts with the source's `timeSlot` lookup when available. Sources that supply only raster ranges support selection of their visible boxes. Process rapid clicks and steps in input order. [Time-slot lookup](InterfaceSpec.md#time-slot-lookup)

Each group can highlight one slot. Several groups can show their selected slots at the same time, even at different positions on the shared time axis. Changing focus between groups preserves their selections. Apply slot lookups, moves and toggles only to the group where the action began.

With the InfoLane selected, Left/Right moves the marker to the previous/next distinct slot start in its scope. At the first or last slot, a step beyond that end leaves the marker in place. Shift+Left/Right moves the marker by one timeline pixel. While highlighting is active, either kind of step shades the slot at the new marker time. A move into a gap in the InfoLane leaves the gap clear until the marker enters another slot through that lane. With highlighting off, stepping moves only the marker.

On audio, video and XY signal lanes, placing the green marker by click, snapped click or arrow key preserves every group's selected slot, including the signal's own group. [Cursor navigation](#cursor-readout)

In each highlighted group, clip its selected interval to the viewport and fill the lane height with the theme foreground at 22% opacity, before drawing the grid, ranges, signals and cursors. For a point or interval projecting to one column, also shade the neighboring pixel on each side where visible. Preserve signal colors, line widths and warning styles. In a comparison, shade the group's data lanes and only the time-slot InfoLane for the selected scope.

#### Display, statistics and measurement

- Support Steps, States, Discrete and hex where applicable. XY defaults to Auto. Offer fixed limits, Fit to capture and scale history. **Set scale limits…** or double-click the field opens the editor. Accept signal units with `m`, `µ`/`u`, `n`. Escape cancels. Use the lower limit as delta baseline.
- **TBD**. Define the presentation of group statistics for the visible interval, the recording and named states, and of marker-interval measurements. These commands are deferred. Stream descriptions, block counts and selected block sizes remain part of the group heading.
- Offer backend filter presets and marker zero. Draw instrument and capture warnings using the [range styles](#shared-timeline-ranges).

#### Media, inspection and export

Media groups offer Play/Pause. The active clock drives the green marker. Offer signal/group and multi-signal CSV/TSV export, editable path/name (default project directory), optional line-count splitting and cancellation.

### Timeline time grid

Use common vertical grid lines and show time/div on the ruler. For target interval `span × 105 / width` (CSS px), round up to 1, 2, 5 or 7 per decade. From 45 s, round up to 1, 2, 5, 10, 15, 30 min, 1, 2, 4, 6, 12 h, or 1, 2, 7, 14 days. Beyond that sequence use decimal steps.

Draw each ruler tick and its grid line at the same horizontal position in every timeline lane. SDS slot outlines follow block boundaries, which can fall between ticks. [SDS rendering checks](SdsTimelineRendering.md#time-grid-alignment)

### Toolbar

Use one ordered action list for toolbar and menu. Provide stream multi-select. Fix `…` at the right edge and scroll only command groups. Separate nonempty groups vertically on the toolbar and horizontally in the menu. Right-align checkboxes and apply changes immediately. Clamp menus to the view. Support keyboard navigation. [Action IDs and defaults](#host-options)

### Cursor readout

On every repaint, clear the complete backing bitmap of each visible lane and the ruler in device pixels. Draw the new frame in CSS coordinates within its own cell. At fractional display scales, verify that moving the cursor clears its former bottom pixel and preserves the separator and the lane below. [Cursor trail check](SdsTimelineRendering.md#cursor-trails-at-lane-boundaries)

With Snap off, move the pointer line on every move and start `cursor` in the input task even with throttled timers. While busy retain only the latest pending position. Paint each result at its queried position on the next paint (`X` for a confirmed miss) and immediately service the pending read. Invalidate stale results on lane exit, channel or Snap mode change, or session retirement.

With Snap active, use the source value signal in the timeline lane under the pointer. For overlaid XY channels, choose the nearest painted waveform at the pointer column by vertical distance. Use channel order to break ties or when the column has no painted waveform. Ruler, empty space and rows without source values offer no snap target. Query transitions and read cursor values on the same channel. A lane or channel change discards the previous transition and any pending replies. The red line appears on the first confirmed transition for the current target and holds while a reply is pending or misses. Switch to a candidate once the latest pointer position is beyond the midpoint by more than 5% of the distance between the two transitions.

Move the fixed marker locally and dispatch its reads by end of task. For a primary click on a signal with Snap active, choose the channel with the pointer rules and apply the same hysteresis at the click time using a confirmed transition on that channel. Place the marker after the transition reply and keep it on a miss or outside a snap target. Compute deltas only against its current reading. Pointer reads progress independently of inspection, media and viewport traffic. For a selected source signal, Left/Right and **Previous/Next Transition** (`prevEdge`/`nextEdge`) step from the fixed marker, or from viewport start if unset. Retire a pending step when the selection changes. Retire all marker lookups superseded by another marker command or move. Shift+Left/Right moves the marker by one timeline pixel. [Lookup rules](InterfaceSpec.md#transition-lookup)

### Seeking during playback

Set the marker immediately. During Play, clicking any lane or the ruler within `[start,end)` continues at the current rate. Outside that interval stop at the clicked time. A paused click stays paused. Explicit Play outside starts at the stream beginning.

A newer command supersedes old reads, acknowledgements and ticks, including during startup. Cancel scheduled audio on seek. Decode the replacement, skip samples elapsed by the acknowledged clock time and play at the acknowledged rate. Invalidate pending sidebar/player frames even within one block. Ticks may coalesce and never seek. An open still retains its frame.

### Inspection views

Inspect each displayed stream at the fixed green marker and apply only its current reply. In each sidebar value row, read the header field or the first content record from that inspection. Keep the value visible when its waveform is unchecked. Previous/Next Block uses the fixed marker when available and visits distinct block starts across displayed streams. A miss preserves position.

Request previews at positive CSS dimensions, preserve aspect ratio, cap encoding at native resolution and refresh on resize. Hidden previews request metadata only. Open a full-frame window in the gesture and read independently. Previews follow the cursor, stills keep their selected frame. Show all returned records, including unplotted/variable-length fields. Highlight the view-local inspection interval. [Inspection RPC](InterfaceSpec.md#time-based-inspection-and-block-navigation)

## Graph types

### Shared timeline ranges

Collect each matching scope once. Paint behind XY, above filmstrip pixels and below cursors. Reproject cached intersections and point markers. Buffer early ranges and repaint on late arrival. An empty batch clears markings. Pending or failed coverage is unknown. Allow overlaps, prioritize quality and skip unknown codes. [Wire codes](InterfaceSpec.md#common-timeline-range-packet)

| Range | Appearance |
| --- | --- |
| Data gap / Time unreliable | Leave gaps blank on graphs that render gaps. Warn on unreliable timing while keeping available data visible. |
| Data error / Capture overflow | Mark invalid or failed data and capture overruns respectively. A separate gap can identify missing time. |
| Measurement out of range / Display clipping / Incomplete capture | Use a red line with tooltip for instrument violations, orange for display clipping and a red outline for incomplete event, exception or thread capture. |
| Highlight / Dim / Outline | Shade the background, reduce emphasis or draw a border respectively. |
| Marker / Run start / Run stop | Draw a vertical at X1. Use blue for program start/stop. |
| Time slot | When enabled, outline covered columns in neutral light gray (`#aaaaaa80`, one CSS pixel). A point occupies one column. [Dedicated SDS display](#sds-time-slot-display) |

### XyGraph

#### Dedicated waveform rows

A host can place an individual XY signal in a row with its name, color and inspection value on the left and one resizable waveform on the right. The row is always enabled while its group is displayed and expanded. The group heading, separator and collapse control span both columns.

| Local viewer API | Behavior |
| --- | --- |
| `viewer.addWaveform(signalId): boolean` | Request a dedicated row for this ID in this viewer. Return true for a new request, false for a duplicate. It can be called immediately after mount. |
| `viewer.removeWaveform(signalId): boolean` | Withdraw that layout request. Return true if it existed. The signal resumes its ordinary layout and previous checkbox selection. |
| `viewer.waveformRows: string[]` | Read a copy of the configured IDs in insertion order. The host can pass this array back at mount or to the HTML writer as `viewerOptions.waveformRows`. |

IDs are opaque nonempty strings. Invalid IDs throw `TypeError`. Apply the layout whenever the assigned catalogue contains a matching raw XY signal in a nonmedia group. An absent or ineligible signal produces no dedicated row. Retain the request across catalogue changes and reconnects until removal or disposal. A focused signal window keeps its single focused presentation. The layout belongs to the host. Persist its IDs with local mount options and pass them to the report writer for offline use. Session state continues to store the underlying checkbox choices.

Render dedicated signals once, in field order, before the remaining selectable list in an XY group. Omit the list title when all signals have dedicated rows. Preserve inspection-only fields, records and derived views. In mixed groups a dedicated signal uses its ordinary field position. Checkbox choices apply only to the selectable signals. Shared-scale calculation includes dedicated signals and checked peers. All rows use the same renderer, cache and [viewport rules](InterfaceSpec.md#viewport-protocol).

#### XyGraph group layout

The default for every nonmedia group containing only XY signals is a selectable list, including a group with one signal. The following rules apply to signals left in that list. Mixed groups use graph-specific rows.

| Area | Behavior |
| --- | --- |
| Group body | One sidebar container beside an independent timeline stack. Scroll both as one group. Size them independently and keep a taller list reachable. The [full-width heading](#presentation-objects) spans both. |
| Sidebar | One **Selected signals** list in signal order. Keep checkbox, name and inspection value on one line even when disabled. Show waveform color only when enabled. Omit auxiliary Y-range/Auto text on all signal entries. Keep scale actions in the context menu. |
| Timeline | Stack one waveform per checked entry in list order, with its color and name as accessible label. Never add a combined plot or a repeated sidebar entry. Clearing every checkbox removes this list’s lanes and XY requests. Dedicated rows remain active. Resize individual lanes from cache. |
| Selection | Link list and lane focus by signal ID. Click either to highlight both when enabled. Up/Down follows display order. Reordering the list reorders lanes. Place optional derived rows below the split body, independent of raw-signal visibility. |

#### Y scale and clipping

In Auto, keep the last display scale on empty results. Fixed limits persist across navigation. Resize locally. After a scale change reproject cached values until the newly normalized block arrives. [Limits and clipping flags](InterfaceSpec.md#xy-scale-encoding)

For each XY lane with a drawable scale, label the upper limit at the top left and the lower limit at the bottom left. In an overlaid lane use the selected signal's scale, or the first signal's scale if none of its signals is selected. Use the theme's editor foreground for both labels and repaint them on a theme change. The limits remain visible when cursor readouts are off.

#### Drawing and cache

1. Process points in increasing X, across encoded series boundaries. In Steps draw one inclusive vertical at X spanning previous exit (if present) and current `min,max,next`. Equal endpoints occupy one pixel. Single `Y` supplies all three values. Incoming 20 plus triple `(7,12,4)` spans 4–20 and exits at 4.
2. Hold outgoing `next` over `[X+1, following X)`. Adjacent points have no intervening horizontal. The final point has only its vertical unless `RightContinuation` authorizes a hold to the exclusive edge. An incoming synthetic carry begins at the original raster origin without a vertical. A viewport between observations shows the carry. Discrete draws each point’s extrema and exit without joins. Timing warnings preserve data.
3. Cache original points and geometry keyed by block, view start, display column duration, mode and visible preview width. Project a source column `X` to `(block.t0 − viewStart) / viewDt + X × (block.dt / viewDt)`. Snap positions within 10⁻⁹ of an integer to that integer, then floor to get the display column. Use the same projection for raster ranges and timed slice and tag items. Ceil exclusive interval ends. A point slot occupies one column. Merge equal XY columns before joining the previous exit. Combine extrema/exits, preserve overflow, use the latest exit/flags and OR clipping flags tied at each extreme. Include the incoming exit’s flag if it extends a bound.
4. End a reprojected confirmed hold at the **original** raster end. Newly exposed time stays blank pending data. Height changes only remap geometry.
5. Recover `v = yMin + (yMax − yMin) × code / 4095`. At CSS height `H`, map to `clamp(round(7 + (1 − (v − lo)/(hi − lo)) × (H − 15)), 0, H − 1)`. Use backing dimensions `round(cssSize × DPR)` and a DPR transform.

For the provisional Steps slope, use the previous exit (including a carry) at the first display column of the aggregate and its own `next` at the last. Visit both extrema in the order with the least total change in Y, choosing the minimum first on a tie. With no predecessor, start at the extremum farthest from `next` (minimum on a tie). Allocate horizontal distance in proportion to each leg's change in Y. Preserve extrema that round to the same pixel. Only the display geometry uses these estimated positions.

| Segment | Integer DPR, one-CSS-pixel stroke with butt caps | Fractional DPR, equivalent pixel cells |
| --- | --- | --- |
| Vertical at `x`, inclusive rows `top…bottom` | `moveTo(x + 0.5, top)`, `lineTo(x + 0.5, bottom + 1)` | `fillRect(x, top, 1, bottom − top + 1)` |
| Hold on row `y`, columns `[left, end)` | `moveTo(left, y + 0.5)`, `lineTo(end, y + 0.5)` | `fillRect(left, y, end − left, 1)` |

Batch equal style and phase in one stroke with separate subpaths. Each point owns its vertical and outgoing hold. Paint the interior in signal color. Omit clipped endpoints from the solid interior. Draw those endpoints and clipped holds in orange `#f0a347`, four columns on/three off, aligned to X=0 (`setLineDash([4,3])`, `lineDashOffset = left mod 7`, or equivalent cells). `TraceOverflow` overrides both segments with solid red `#f14c4c`. Carries keep their source style. Ordinary points resume signal color. [Expected pixels](#two-trace-drawing-example)

#### Recording comparison

SDS Compare aligns starts or corresponding events to zero for one numeric signal per recording from two recordings with matching units. Stack lanes on one Y scale. Preserve source identity, caches, annotations and routing for inspection and export.

With `sharedYScale:true`, when a waveform lane in an expanded comparison group intersects the viewport, request **all enabled signals in that group** together, including its offscreen lanes. Fit to recording uses the same set. Recompute when membership or limits change. [Comparison inspection](BackendExampleSpec.md#comparison-inspection-result)

### Graph slices

Draw each slice start as a two-CSS-pixel vertical stroke in the signal color, with its text just to the right in the theme foreground. In States mode, shade the duration at 24% opacity when it spans more than one display column. Include intervals already active at the left edge and leave gaps between intervals clear. Discrete mode shows the starts and labels. [Slice reduction and item encoding](InterfaceSpec.md#item-blocks)

### Tag lane

Use one sidebar/timeline row. Anchor labels at their X column and draw interval extents from common highlights. Identify kind and scope. Keep colliding tags individually addressable even when labels share a column. [SDS tag rules](#data-tags)

### Audio

In an expanded audio group, put the Play/Pause button immediately before the stream name in the group heading. Use the stream label there once. Place format, bit depth, channel count and sample rate in a separate, wrapping line below the heading in the sidebar, for example `PCM 16 bit · 2 ch · 16000 Hz`.

For each audio channel with a nonblank catalogue signal `label`, show that label on its own line below the format, including for mono. Omit the channel label if it is missing, empty or whitespace only. Channel IDs and field names are used for binding and inspection. All assigned channels keep their waveform and playback behavior.

Every PCM channel uses the XY waveform renderer. Play bounded chunks at the acknowledged rate against the worker clock. [Chunk, gap and error contract](InterfaceSpec.md#pcm-media)

| Read outcome | Renderer action |
| --- | --- |
| Empty playback range or first read returns `null` | Hold the clock and marker at the Play/Seek target with a paused seek. |
| Read-ahead returns `null` | Stop requesting chunks, cap the marker at the last accepted end and play the scheduled tail. Hold the clock there immediately if already finished, otherwise when the tail ends. |
| Obsolete read/completion | Ignore after a newer command, stream change or disposal. A new Play/Seek may read again. |
| Decode or RPC failure | Report the error. A successful empty read requires no decode, retry or error message. |

### Video

- Anchor at source time. Full frame width is `max(1, round(laneHeight × sourceWidth / sourceHeight))`. Clip at viewport and next frame. Zoom changes anchor spacing. Resize rescales crops proportionally.
- Reproject cached crops during navigation. First paint may be progressive. Keep an existing raster and hit rectangles until replacements settle, then swap both together. Matching empty clears both. Partial failure keeps valid replacements, total failure keeps the previous raster. Reuse bitmaps, release superseded reads, ignore late decodes.
- Use frame time `t`, falling back to `block.t0 + item.x × block.dt`. Left crop offset is `max(0, item.x − floor((t − block.t0) / block.dt))`. Scale offset and width by `currentLaneHeight / item.height`. Position at the projected anchor, using proportional reserve up to the next anchor. Round both destination edges to the nearest backing pixel before subtracting. Preserve gaps.
- Hit-test painted rectangles only, excluding right and bottom edges. Request the still at its frame time. [Filmstrip fields](InterfaceSpec.md#item-blocks)

### Spectrogram

Offer **Show Spectrogram** independently for every assigned XyGraph signal with analysis samples, including unchecked signals and PCM channels. Also offer it for video sources with brightness samples. The action is off by default and the worker computes the FFT from the selected input. List actions for unnamed channels in the audio group menu.

Plot time horizontally and linear frequency from DC (bottom) to Nyquist (top). Show `dB rel. peak` and the input label when available. Omit numeric limits. Missing windows are transparent. Indicate insufficient data when none is valid. [Analysis](InterfaceSpec.md#spectrogram-analysis)

### Vector3D

Offer the group view when the backend declares `vector3D` and all three input signals are assigned. Use the declared axis order and label. Offer the same toggle on the group and its input signals, including hidden inputs. Keep one lane and restore its selection independently from the input waveforms. Draw an isometric triad and vector every 64 CSS px with consistent axes and scale. The focused window shows one large vector and numeric XYZ at the green marker. [Source declaration](InterfaceSpec.md#source-catalogue-and-view-configuration)

### Custom views

Place custom presentations below their signal or stream. Isolate renderer errors to the lane. Disposing the registration removes its rows. **Load Custom View…** accepts an explicitly selected module in a trusted workspace for the extension session. [Registration and report inclusion](#custom-view-api)

### Interactive HTML and evidence reports

Open with the exported zoom, marker and visibility, including a detached window’s selection. Keep terminal point tags and time slots inside the right edge when fitting the capture or restoring its upper bound. Allow enabling any recorded stream. Navigation, inspection, media and custom views work offline. HTML re-export copies the same capture with current display state. Measurement links move the marker to the cited observation. [Report contract](InterfaceSpec.md#create-and-reopen-an-interactive-html-report)

## SDS Viewer profile

### SDS layout and controls

| Element | SDS profile |
| --- | --- |
| Layout | Top ruler, sidebar minimum 80 px, one panel per displayed stream. Show the catalogue label once in its full-width heading. To the right show `<description> blocks: <count> size: <bytes> bytes`, using the catalogue count and selected inspection payload size (— if unknown). Omit absent description. The status bar shows the recording label, visible interval, cursor wall-clock time, active stream’s original block timeslot when available, and loading or validation status. |
| Default toolbar | **Displayed Streams** (`list-selection`), **Zoom In** (`zoom-in`), **Zoom Out** (`zoom-out`), **Zoom to Fit** (`screen-full`), **Previous Block** (`arrow-left`), **Next Block** (`arrow-right`), **Add Data Tag File** (`new-file`). Use Codicons and tooltips. Zoom at center. Fit displayed streams and applicable tags. Changing selection preserves the recording label and viewport. |
| Tags | Place one tag lane below the ruler when an applicable file exists, including an empty file. [Scope and labels](#data-tags) |
| Media | Sidebar shows image format, dimensions and proportional preview, or the [audio layout](#audio). The right pane shows a filmstrip or waveform. Double-click a frame in the filmstrip to open the full-size image. Both media panels omit scalar checkboxes. |
| Values | Use the [XY group layout](#xygraph-group-layout) for scalar streams and comparisons, with one stacked lane per enabled signal. Header fields appear once per block, content records in full in a table. Show class values as `2 (car)` or `7 (?)` in tables/tooltips and plot their numeric index. Unknown labels leave the block valid. |

For the SDS layout, the host passes `rulerPosition:"top"`, `zoomAnchor:"center"`, `fitScope:"displayed"` and `visibleActions:["streams","in","out","fit","prev","next","addTag"]`. Offer tag creation for sources with the `addTagFile` capability in editable views. [Mount options](#host-options)

Only the SDS demo's VS Code host adds `pauseUpdates` to `visibleActions` for recording panels. Comparisons, HTML reports and other shipped hosts omit it. This opt-in uses the host configuration and requires no backend capability or new RPC. **Pause Viewport Updates** holds the panel's cached graphs and ranges while the user zooms or pans. **Resume Viewport Updates** requests the visible lanes at the current zoom. [SDS demo verification](SdsTimelineRendering.md#audio-zoom-while-a-reply-is-pending)

### SDS time-slot display

The SDS backend declares an [InfoLane](#infolane) labelled **Info** for a stream once it has at least one indexed block. In an SDS comparison, label each eligible substream's row `Info · <source name>`. Display the declared rows directly below the expanded group heading.

Bind the lane directly to its scope and draw the declared `0x17` range type using the common [point and interval styles](#shared-timeline-ranges). Leave gaps clear. Request ranges when the lane is visible in the viewport, including when all signal curves are unchecked. Recreate the lane from the source catalogue when reopening a desktop view or HTML report. [SDS intervals](BackendExampleSpec.md#sds-time-slot-boxes)

When the speech example supplies word intervals, draw their **Slices** signal in the audio group's **Info** row alongside the slot boundaries. The colored stroke before each word marks its clip start and the translucent area extends to the clip end. Clicking the word selects the underlying time slot. [SDS speech prompts](BackendExampleSpec.md#sds-speech-prompts)

When enabled for a signal lane, draw time-slot boxes behind waveform and XY graphs and above filmstrip pixels. The optional audio overlay fills the inspected block in `#aaaaaa30` during ordinary marker inspection. Suppress that inspection fill while the group's slot lane is selected or a slot in the group is highlighted. Use the same per-lane overlay settings in focused windows. [Time-slot selection](#time-slot-selection)

### Data tags

Show recording-wide tags for every selection and stream tags for visible streams. Label stream tags `<streamId> · <text>` and recording tags with their text. Distinguish points and intervals by extent. **Add Data Tag File** selects a scope. In the [YAML fixture](BackendExampleSpec.md#sds-tag-files), draw **A · trigger** at 10 and **A · gate, open** at 25, highlighting columns 25–39.

### Restoring a view

Restore stream and signal visibility, derived views and layers. Before the first viewport, restore finite start and positive finite span in matching units, otherwise Fit. Later indexing preserves a restored interval. Restore the paused marker, then focus and scroll after row creation. Legacy XY overview focus maps to the enabled `focus.signal` lane or the group heading. Report an unreadable/unsupported companion and allow viewing. Divider width is session-local. [State storage](BackendExampleSpec.md#project-state-and-lifecycle)

## GUI acceptance

<a id="acceptance-cases-for-017"></a>
<a id="acceptance-cases-for-0110"></a>

### Navigation, media and persistence

| Exercise | Expected |
| --- | --- |
| Span 1000, two +100 px wheel events or one +4 px precision event | Spans `1000 × exp(0.6)` or `1000 × exp(0.018)`. In a 500 px ruler starting at zero, time 200 remains at pixel 100, even on a blank filmstrip. |
| Continuous pointer moves with throttled timers and a delayed read, then leave/change lane | Values update during motion at their queried positions. First completion dispatches latest pending read. A late result cannot snap the line or revive a retired label. |
| Hold Shift and move back and forth between transitions at 40 and 60, then left-click | The red line switches from 40 to 60 past 51, and returns to 40 below 49. During delayed reads it holds its confirmed transition. The green marker uses the same threshold for the click and moves once the transition is confirmed. |
| Select A, hold Shift over B, then move to C while B's reply is pending | Snap reads B and then C. The late reply for B leaves C untouched. Left-click places the marker using C. Changing the selection while hovering leaves the mouse snap target on C. |
| Select A, hover B and step right twice, then left, in generic and SDS profiles | Keys and transition buttons follow successive edges of A from the marker. Switching selection retires a pending step. Block buttons still visit block starts. |
| Left drag 50 px right in [0,1000] at width 500, then right drag 75% to 25% | Start −100, shaded interval [150,650], Fit on release. Escape, cancel or stationary right-click preserves marker. |
| Open a context menu, then click its originating sidebar cell, the timeline, or another control outside the menu | Each click dismisses the menu and still performs the clicked control’s normal action. |
| Open mono and stereo audio with a narrow sidebar | Play/Pause and the stream name share the heading. Format stays below the heading and wraps. Each channel with a supplied name has its own line. |
| Set the only audio channel's catalogue label to `Channel 1`, then to `""`, then omit it | The channel name appears only with the supplied nonblank label. The same signal remains plotted in each case. |
| 3 × 1 image at height 4, visible destination [1,2) | Width 12, one native pixel, `sourceX=0.25, sourceWidth=0.25, sourceHeight=1`. Click sets marker. Double-click hits only painted pixels. |
| Two 32 px frames at 2.10 and 16.99, unit raster, zoom 1.06 | Nominal first crop 14. New anchors 2 and 18 consume both reserve columns. At fractional DPR the second frame owns the shared edge. |
| Replace A with two B crops, one fails | A remains interactive until B settles. Only B’s good crop paints and hits. Ignore a late empty A. |
| Play [10,30), click 26 then 14 before acknowledgement, then 30 | Continue at 14, stop at 30. For seek 0.60 s acknowledged at 0.65 s at rate 2, use offset 0.05 s at twice source rate. |
| Hide a field, pan/zoom, mark, focus, scroll, reopen at another width | Restore selection, interval, paused marker, focus and scroll independently per recording, variant and panel. |
| First PCM read or read-ahead returns null, then seek before old completion | First holds at target. A buffered tail plays to its confirmed end. Only current output can stop the clock. |
| All toolbar commands enabled in a narrow window | Full `…` hit area at both scroll extremes. The menu fits and works with the keyboard. |

<a id="acceptance-cases-for-019"></a>
<a id="acceptance-cases-for-0111"></a>

### Lanes, layers and analysis

| Exercise | Expected |
| --- | --- |
| Enable XY signals A/B, resize A, clear B then A | Two entries and lanes initially. Resize only A using cache. Disabled B keeps its reading. All off leaves both entries, no XY traces. |
| Add A twice before registration, with A initially unchecked and B checked | One dedicated row for A with no checkbox, one list entry for B. The visible raw traces are A and B. Unchecking B leaves only A. Removing A restores its unchecked entry. |
| Start with A alone, add B to the catalogue, collapse and reopen the group | The host’s dedicated choice for A survives. B follows its own checkbox. With default options both use the selectable list, including when A is alone. |
| Reassign or remove A, restore it, and reopen HTML with the same layout | Request A only while assigned, eligible and displayed under the viewport rules. Render it once on return. Preserve full-capture export and the report’s dedicated rows on re-export. |
| Reorder nested XY, uncheck one, collapse and reopen | Full-width header/toggle remains. One click each way preserves order, checked lanes, derived choices and focus behavior. One value line per signal, scale editor available, no pin action. |
| With comparison lane A visible and enabled B offscreen, change limits and uncheck B | Request and scale both until B is disabled. Then use A alone. Repeat offline. |
| Restore legacy overview focus for B | Enabled B receives focus, otherwise heading. Preserve interval and marker. |
| Open the gyro fixture in a light theme with cursor readouts off, then enable its declared 3D view, X spectrogram and custom angular speed | All three XY lanes show their upper and lower limits in the theme foreground. The fixture has 96 × 32 float32 XYZ samples at 256 Hz (12 s). X has 16 Hz and is 60 deg/s at 3 s. Z has 32 Hz. Each view can detach. [Fixture generator](examples/gyroscope/generate.py) |
| Remove the vector declaration while keeping the same XY signals and metadata | The 3D view and its menu action disappear. The spectrogram remains available on each XY signal. |
| Hide 3D in the gyro group menu and reopen the report | **Show 3D angular velocity** is unchecked in the group and input menus. Each command restores exactly one painted lane. |
| Restore one of two eligible gyros, then remove one required axis | Only chosen stream gains the lane and loses eligibility. Other stream stays eligible. |
| Append a top-level InfoLane, then insert another before a group. Insert an InfoLane before the split XY area inside the group. | Both cells follow the same order and have the same height as a group heading. Collapse hides the child lane, and re-expansion restores its position. Top-level lanes retain their order. |
| Add a host caption to a source InfoLane by group and row ID. Pan, zoom and click a slot under the caption. | One labelled row contains the fixed caption and the timed content. The caption stays in place and the slot hit follows the time axis. |
| Toggle **Time-slot boxes** on an audio lane, a filmstrip and an XY lane in turn. | Only the selected lane's overlay changes. All overlays start off. The dedicated **Info** lane follows the catalogue declaration throughout. |
| Open speech recording 1 on desktop and offline. Zoom across the first two words. | The orange stroke before `zero` in **Info** marks its clip start at 0.500 s. The translucent orange interval ends at 1.280875 s. Slot boundaries continue through the pause until `one` starts at 1.780875 s. The PCM channel is the audio group's only waveform. |
| With overlays off, click slot A, then B, then a different pixel inside B. | The marker visits each slot start. The background moves from A to B across the group, then clears. Signal colors and stroke widths match the unselected traces. |
| Step left and right on **Info**, then Shift-step across a slot boundary. Repeat with shading off. | Plain steps visit distinct slot starts. Shift-steps move one timeline pixel. Active shading follows the marker into the new slot. Stepping with shading off leaves it off. |
| Highlight slot A in **Info**. Click inside slot B on a signal in the same group, then use Left/Right. Repeat for audio, video and XY, including a snapped click on XY. | The green marker follows signal navigation. Slot A stays shaded throughout. |
| Select an audio **Info** slot. Click an XY signal in another group and step right. | Audio keeps its original slot shaded. The shared marker moves and XY shading stays off. |
| With the audio slot still shaded, click a slot in XY **Info** and step to the next XY slot. Click the selected audio slot again, then toggle off the selected XY slot. | Both slots are shaded together. Only the XY shading moves during the step. Toggling audio off leaves the XY slot shaded until its own toggle. |
| Open an SDS audio recording with a tag file, then clear every selectable curve in an SDS group and pan. | **Data tags** appears below the ruler. The backend-declared **Info** lanes keep showing ranges. A visible lane can request ranges with an empty trace list. |
| Open an empty SDS stream, append a complete block with zero payload bytes, then empty the stream again. | The scope advertises support throughout. The **Info** lane appears with the point slot and is removed when the stream becomes empty. |
| Compare two recordings with different SDS block boundaries and select a slot in the first recording's **Info** row. | Each row identifies its source and shows its own boundaries. Shading follows the first source's interval on its InfoLane and on both data lanes. |
| Reopen project/report with slots enabled, selected derived lanes and legacy renderer mutes | Restore the slots and cursor settings. Draw all selected lanes and save the updated view state without renderer mutes. |
| 8 Hz PCM tone and video brightness at 64 Hz | Both peak at 8 Hz. A gap invalidating an FFT window leaves a transparent column on desktop and offline. |

### Viewer lifecycle

On desktop and offline, query API version before mount and on every presentation type, including custom renderer wrappers. Each returns `0x0100`. Rebuild rows, retain assigned renderers, dispose and remount. One context-menu gesture triggers once. Include disabled signals, stereo channels, derived/focused windows and keyboard focus.

### Two-trace drawing example

For the [two-trace binary fixture](InterfaceSpec.md#two-trace-conformance-example), paint each matching block on arrival.

| Trace | Expected drawing across columns 0 through 5 |
| --- | --- |
| 11, voltage | The left carry holds 256 in columns 0–1. Column 2 joins 256 to 512. Columns 3–5 are blank. |
| 12, current | Column 0 is blank. Column 1 spans 512 through 3072 in red. Columns 2–3 hold 2048 in red. Column 4 joins 2048 to 1024 in the default color. Column 5 is blank. |

Any delivery order gives the same drawing. Removing trace 12 before delivery preserves trace 11. Superseding both routes discards both old replies.

### GUI open questions

- Hit testing for overlapping slices and placement of colliding tag labels.
- Measurable responsiveness at large recording sizes and row counts.
- Compatibility rules for future GUI API major and minor versions.
- Additional drawing modes beyond Steps/Discrete, including a connected Line. [Source-data requirements](InterfaceSpec.md#interface-open-questions)
