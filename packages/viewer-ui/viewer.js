/**
 * Copyright 2026 Arm Limited
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
// generated with AI

/* SPDX-License-Identifier: Apache-2.0 */
(function (global) {
  'use strict';

  const analysisViews = require('./analysis-views');
  const { ViewerObject, RowList, SidebarGroup, SidebarItem, ValueSidebar, MediaSidebar, InfoLane, TimelineLane, TimelineRenderer,
    rendererClass, element, iconButton, num, snapCanvas, timeSlotOverlayId } = require('./viewer-objects');
  const { annotations } = require('./annotations');
  const { UI_EVENT_VERSION, EVENT_FLOW_VERSION, SessionEvents, uiEvent } = require('./ui-events');
  const mouseModifiers = e => ({shiftKey: !!e.shiftKey, ctrlKey: !!e.ctrlKey, altKey: !!e.altKey, metaKey: !!e.metaKey});
  const colours = ['#38a5e8', '#ee9950', '#67bc8e', '#bf8dde', '#ddbf48', '#ec80a2', '#67c6cc'];
  const rangeColours = new Map([
    [1, '#a0936650'],
    [2, '#ffc03f55'],
    [3, '#e34c5850'],
    [4, '#ef565668'],
    [5, '#ff605455'],
    [6, '#db5c6766'],
    [16, '#449ad82b'],
    [17, '#8a8a8a35'],
    [18, '#8393aa'],
    [19, '#8a9eb2'],
    [20, '#5189cf'],
    [21, '#5189cf'],
    [22, '#f0a34755'],
    [23, '#aaaaaa80'],
  ]);
  const rangeLabels = new Map([
    [1, 'Data gap'],
    [2, 'Unreliable time'],
    [3, 'Data error'],
    [4, 'Capture overflow'],
    [5, 'Outside the instrument measurement range'],
    [6, 'Incomplete capture'],
    [22, 'Display clipping'],
  ]);
  const cursorToggles = new Set(['marker', 'cursor', 'guides', 'labels']);
  const snapHysteresis = 0.05;
  const defaultActions = ['in', 'out', 'fit', 'end'];
  const overlaySelection = value => new Set(Array.isArray(value) ? value.filter(id => typeof id === 'string' && id) : []);
  const finite = Number.isFinite;
  // Routes hold a request ID, retryRead for a pending retry, or null for a terminal failure.
  const retryRead = Symbol('retry viewport read');
  const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
  const timeUnits = { ns: 1, us: 1e3, µs: 1e3, ms: 1e6, s: 1e9 };

  function transitionWithHysteresis(previous, candidate, time) {
    if (!finite(previous)) return candidate;
    const threshold = previous + (candidate - previous) * (0.5 + snapHysteresis);
    const crossed = candidate > previous ? time > threshold : time < threshold;
    return crossed ? candidate : previous;
  }
  function timeText(value, unit = 'ns') {
    if (!finite(value)) return '—';
    const ns = value * (timeUnits[unit] || 1),
      abs = Math.abs(ns);
    for (const [suffix, factor] of [
      ['d', 864e11],
      ['h', 36e11],
      ['min', 6e10],
      ['s', 1e9],
      ['ms', 1e6],
      ['µs', 1e3],
      ['ns', 1],
    ]) {
      if (abs >= factor || factor === 1) return `${num(ns / factor)} ${suffix}`;
    }
  }
  // The recording ruler uses a single precision for every visible stream.
  function blockTimeText(seconds, microseconds) {
    if (!finite(seconds)) return '—';
    const scale = microseconds ? 1e6 : 1e3;
    const ticks = Math.round(Math.abs(seconds) * scale);
    const whole = Math.floor(ticks / scale);
    const hours = Math.floor(whole / 3600);
    const minutes = Math.floor(whole / 60) % 60;
    const pad = n => String(n).padStart(2, '0');
    const prefix = hours ? hours + ':' + pad(minutes) + ':' : minutes ? minutes + ':' : '';
    const ms = Math.floor(ticks / (scale / 1000)) % 1000;
    return (seconds < 0 && ticks ? '-' : '') + prefix + (prefix ? pad(whole % 60) : whole) +
      ':' + ms + (microseconds ? '.' + ticks % 1000 : '');
  }

  function parseScale(text, unit = '') {
    const match = String(text)
      .trim()
      .match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(.*)$/);
    if (!match) return NaN;
    const suffix = match[2];
    if (suffix === '' || suffix === unit) return Number(match[1]);
    const prefix = suffix.slice(0, 1);
    const multipliers = { n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3, k: 1e3, M: 1e6 };
    return Object.hasOwn(multipliers, prefix) && (suffix.length === 1 || suffix.slice(1) === unit)
      ? Number(match[1]) * multipliers[prefix]
      : NaN;
  }
  function division(target, unit = 'ns') {
    const seconds = (target * (timeUnits[unit] || 1)) / 1e9;
    if (seconds >= 45) {
      const choices = [
        60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200, 86400, 172800, 604800, 1209600,
      ];
      const step = choices.find((value) => value >= seconds);
      if (step) return (step * 1e9) / (timeUnits[unit] || 1);
    }
    const decade = 10 ** Math.floor(Math.log10(target));
    return ([1, 2, 5, 7, 10].find((n) => n * decade >= target) || 10) * decade;
  }
  function assert(ok, reason) {
    if (!ok) throw new Error(reason);
  }
  function decodeBlock(buffer, req, names, targetTrace) {
    const v = new DataView(buffer);
    assert(v.byteLength >= 32, 'Truncated block header');
    const u16 = (off) => v.getUint16(off, true),
      u32 = (off) => v.getUint32(off, true),
      f64 = (off) => v.getFloat64(off, true);
    const size = u32(0),
      offset = u16(4),
      type = u16(8),
      kind = v.getUint8(10),
      target = u32(20);
    assert(
      size === v.byteLength && offset <= size && v.getUint8(6) === 1 && offset >= 48,
      'Invalid data block',
    );
    assert(
      u32(12) === req.sessionId &&
        u32(16) === req.requestId &&
        u32(24) === req.viewportRevision &&
        u32(28) > 0,
      'Response binding mismatch',
    );
    const t0 = f64(32),
      dt = f64(40);
    assert(t0 === req.t0 && dt === req.dt, 'Unexpected response raster');
    const out = {
      kind,
      target,
      type,
      t0,
      dt,
      revision: req.viewportRevision,
      dataRevision: u32(28),
      width: req.width,
      ranges: [],
      points: [],
      items: [],
    };
    if (kind === 2) {
      assert(
        type === 0 && req.rangeScopeIds.includes(target) && (size - offset) % 5 === 0,
        'Invalid range block',
      );
      out.rangeKinds = new Set();
      for (let off = offset; off < size; off += 5) {
        const x = u16(off) - 1,
          end = u16(off + 2) - 1;
        assert(x >= -1 && end >= x && end <= req.width, 'Invalid range');
        const what = v.getUint8(off + 4);
        out.rangeKinds.add(what);
        out.ranges.push({ x, end, what });
      }
      return out;
    }
    const trace = targetTrace || req.traces.find((t) => t.traceId === target);
    assert(kind === 1 && trace && trace.graphType === type, 'Unknown graph target');
    const name = names.get(type);
    if (trace.analysis && type === 5) return analysisViews.decodeSpectrum(out, v, offset);
    if (trace.analysis && (type === 6 || type === 7)) {
      out.items = size === offset ? [] : JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, offset)));
      assert(Array.isArray(out.items) && out.items.every(item => item && Array.isArray(item.values) &&
        item.values.length === trace.analysis.inputs.length && item.values.every(finite) &&
        (item.cursor ? finite(item.time) : (item.time === undefined || finite(item.time)) &&
          Number.isInteger(item.x) && item.x >= 0 && item.x < req.width)), 'Invalid sampled vectors');
      if (out.items.at(-1)?.cursor) out.cursorSample = out.items.pop();
      return out;
    }
    if (customDecoders.has(name))
      return Object.assign(
        out,
        customDecoders.get(name)({ view: v, offset, size, request: req, trace, block: out }),
      );
    if (name !== 'xy') {
      assert(['tags', 'slices', 'filmstrip'].includes(name), 'Unsupported graph format');
      if (size > offset) out.items = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, offset)));
      assert(Array.isArray(out.items), 'Invalid graph items');
      return out;
    }
    assert(offset >= 64 && (size - offset) % 2 === 0, 'Invalid XyGraph header');
    out.min = f64(48);
    out.max = f64(56);
    assert(
      finite(out.min) &&
        finite(out.max) &&
        (out.min < out.max || (offset === size && out.min === 0 && out.max === 0)),
      'Invalid Y scale',
    );
    if (trace.scale?.mode === 'fixed')
      assert(out.min === trace.scale.min && out.max === trace.scale.max, 'Unexpected fixed scale');
    let x = null,
      last = null,
      anchorPending = false;
    for (let off = offset; off < size; off += 2) {
      const word = u16(off);
      if (!(word & 0x8000)) {
        assert(!anchorPending, 'Empty XY series');
        x = word - 1;
        anchorPending = true;
        continue;
      }
      const tag = (word >> 12) & 7,
        y = word & 4095;
      if (tag === 4) {
        assert(last && !anchorPending, 'Unbound XY annotation');
        const count = y & 15,
          subtype = y >> 4,
          data = [];
        assert(off + 2 * count < size, 'Truncated annotation');
        for (let i = 0; i < count; i++) {
          off += 2;
          assert((u16(off) & 0xf000) === 0xd000, 'Invalid annotation data');
          data.push(u16(off) & 4095);
        }
        if (subtype === 1 && count === 0) last.overflow = out.hasOverflow = true;
        if (subtype === 2 && count === 6)
          last.cycles = BigInt.asIntN(
            64,
            data.reduceRight((n, d) => (n << 12n) | BigInt(d), 0n),
          );
        if (subtype === 3 && count === 1) {
          last.clip = data[0];
          if (last.clip) out.hasClipping = true;
        }
        if (subtype === 4) {
          assert(count === 0 && off + 2 === size, 'Invalid right continuation');
          out.continuesRight = true;
        }
        continue;
      }
      assert(x !== null && x < req.width && (!last || x > last.x), 'Invalid XY column');
      last = { x, low: y, high: y, next: y, single: true, overflow: false, clip: 0 };
      if (tag === 1) {
        assert(
          x >= 0 && off + 4 < size && u16(off + 2) >> 12 === 10 && u16(off + 4) >> 12 === 11,
          'Truncated Min/Max/Next',
        );
        last.high = u16(off + 2) & 4095;
        last.next = u16(off + 4) & 4095;
        last.single = false;
        assert(last.low <= last.high, 'Invalid Min/Max/Next');
        off += 4;
        x = null;
      } else {
        assert(tag === 0, 'Unexpected XY word');
        ++x;
      }
      anchorPending = false;
      out.points.push(last);
    }
    assert(!anchorPending, 'Empty final XY series');
    return out;
  }
  function clippingFlagsAt(bound, a, flagsA, b, flagsB) {
    return (bound === a ? flagsA : 0) | (bound === b ? flagsB : 0);
  }
  function rasterPosition(block, column, start, dt) {
    // Work in display columns so a large absolute timestamp cannot swallow a pixel boundary.
    const position = (block.t0 - start) / dt + column * (block.dt / dt);
    const nearest = Math.round(position);
    return Math.abs(position - nearest) <= 1e-9 ? nearest : position;
  }
  function spreadZoomColumn(point, previous, left, right, append) {
    const { low, high, next, clip, overflow } = point;
    const entry = previous?.next ?? (Math.abs(low - next) >= Math.abs(high - next) ? low : high);
    // Both orders visit the same extrema. Choose the shorter path from entry to exit.
    const lowFirst = Math.abs(entry - low) + Math.abs(high - next) <=
      Math.abs(entry - high) + Math.abs(low - next);
    const min = { value: low, flag: clip & 3 }, max = { value: high, flag: (clip >> 2) & 3 };
    const first = lowFirst ? min : max, second = lowFirst ? max : min;
    const distance = Math.abs(entry - first.value) + (high - low) + Math.abs(second.value - next);
    function emit(x, value, flag, connect) {
      append({ low: value, high: value, next: value, single: true, overflow,
        clip: flag | (flag << 2) | (flag << 4), arrival: connect ? value : undefined }, x);
    }
    const position = travelled => left + Math.round((right - left) * (travelled / distance));
    const toFirst = Math.abs(entry - first.value);
    emit(left, entry, (previous?.clip >> 4) & 3, false);
    emit(position(toFirst), first.value, first.flag, true);
    emit(position(toFirst + high - low), second.value, second.flag, true);
    emit(right, next, (clip >> 4) & 3, true);
  }
  function projectedPoints(block, start, dt, steps = false, previewWidth = 0) {
    const points = [];
    function append(p, x, carry = false) {
      // A separately encoded exit also contributes to this display column's extent.
      const low = Math.min(p.low, p.next), high = Math.max(p.high, p.next);
      let lowClip = 0, highClip = 0;
      if (p.clip) {
        const exitClip = (p.clip >> 4) & 3;
        lowClip = clippingFlagsAt(low, p.low, p.clip & 3, p.next, exitClip);
        highClip = clippingFlagsAt(high, p.high, p.clip & 12, p.next, exitClip << 2);
      }
      const prev = points[points.length - 1];
      if (prev && prev.x === x) {
        const mergedLow = Math.min(prev.low, low), mergedHigh = Math.max(prev.high, high);
        if (prev.clip || p.clip) {
          lowClip = clippingFlagsAt(mergedLow, prev.low, prev.clip & 3, low, lowClip);
          highClip = clippingFlagsAt(mergedHigh, prev.high, prev.clip & 12, high, highClip);
        }
        prev.low = mergedLow;
        prev.high = mergedHigh;
        prev.next = p.next;
        prev.single = prev.low === prev.high;
        prev.overflow ||= p.overflow;
        prev.clip = lowClip | highClip | (p.clip & 48);
      } else points.push({ ...p, x, carry, low, high, clip: lowClip | highClip | (p.clip & 48) });
    }
    for (let i = 0; i < block.points.length; i++) {
      const p = block.points[i];
      const carry = p.x === -1;
      if (carry && !steps) continue;
      const x = carry ? Math.floor(rasterPosition(block, 0, start, dt)) - 1
        : Math.floor(rasterPosition(block, p.x, start, dt));
      if (previewWidth && !carry && x < previewWidth && (p.low !== p.high || p.low !== p.next)) {
        const right = Math.floor(rasterPosition(block, p.x + 1, start, dt)) - 1;
        if (right > x && right >= 0) {
          spreadZoomColumn(p, block.points[i - 1], x, right, append);
          continue;
        }
      }
      append(p, x, carry);
    }
    // Join only finished display columns. A predecessor's exit changes the
    // vertical extent, but the hold and its clipping bits belong to this point.
    if (steps) {
      for (let i = 1; i < points.length; ++i) {
        const point = points[i], previous = points[i - 1];
        if (point.arrival !== undefined) continue;
        if (previous.next < point.low) {
          point.low = previous.next;
          if (previous.clip & 16) point.clip |= 1;
          point.single = false;
        } else if (previous.next > point.high) {
          point.high = previous.next;
          if (previous.clip & 32) point.clip |= 8;
          point.single = false;
        }
      }
    }
    return points;
  }
  function safeImage(src) {
    return typeof src === 'string' && /^data:image\/(?:png|jpeg|webp|bmp|gif);base64,/i.test(src);
  }
  function filmTime(block, item) {
    return finite(item.time) ? item.time : block.t0 + item.x * block.dt;
  }
  function filmRect(block, index, start, dt, availableHeight, dpr) {
    const item = block.items[index];
    if (!(item.width > 0 && item.height > 0 && availableHeight > 0)) return;
    const time = filmTime(block, item);
    // A left-clipped PNG starts some pixels into its frame. Keep those pixels at
    // their original offset when a cached zoom moves the frame's time anchor.
    const offset = Math.max(0, item.x - Math.floor((time - block.t0) / block.dt));
    const scale = availableHeight / item.height;
    const x = Math.floor((time - start) / dt) + offset * scale;
    const next = block.items[index + 1];
    const nextX = next ? Math.floor((filmTime(block, next) - start) / dt) : Infinity;
    const width = Math.min((item.width + (item.guardRight || 0)) * scale, nextX - x);
    if (width > 0) {
      const sourceWidth = (item.sourceWidth ?? item.width) * (width / (item.width * scale));
      // Two crops meeting at one time anchor share the exact backing-pixel edge.
      const left = Math.round(x * dpr) / dpr;
      const right = Math.round((x + width) * dpr) / dpr;
      if (right > left) return { x: left, width: right - left, sourceWidth };
    }
  }
  function releaseFilmImages(block, displayed, replacement) {
    if (!block?.filmImages) return;
    for (const [src, frame] of block.filmImages) {
      if (
        frame.state !== 'loading' ||
        displayed?.filmImages?.get(src) === frame ||
        replacement?.filmImages?.get(src) === frame
      ) continue;
      frame.state = 'cancelled';
      frame.image.onload = frame.image.onerror = null;
      frame.image.removeAttribute('src');
    }
  }
  const groups = [
    [
      ['streams', 'Displayed Streams', 'list-selection', 'Choose stream panels'],
      ['addTag', 'Add Data Tag File', 'new-file', 'Create a tag file for this recording'],
    ],
    [
      ['in', 'Zoom In', 'zoom-in', 'Reduce the visible time range'],
      ['out', 'Zoom Out', 'zoom-out', 'Increase the visible time range'],
      ['fit', 'Zoom to Fit', 'screen-full', 'Fit displayed streams and tags'],
      ['pauseUpdates', 'Pause Viewport Updates', 'debug-pause', 'Keep the current raster while zooming and panning'],
      ['end', 'Jump to End', 'go-to-file', 'Show the end of the recording'],
    ],
    [
      ['prev', 'Previous Block', 'arrow-left', 'Inspect the previous recorded block'],
      ['next', 'Next Block', 'arrow-right', 'Inspect the next recorded block'],
      ['prevEdge', 'Previous Transition', 'chevron-left', 'Go to the previous transition'],
      ['nextEdge', 'Next Transition', 'chevron-right', 'Go to the next transition'],
      ['snap', 'Snap to Transition', 'magnet', 'Snap the cursors to signal transitions'],
    ],
    [
      ['marker', 'Show Marker', 'location', 'Show the fixed green marker'],
      ['cursor', 'Show Cursor', 'symbol-ruler', 'Show the pointer time'],
      ['labels', 'Show Readouts', 'symbol-number', 'Show cursor and marker values'],
      ['guides', 'Horizontal Guide', 'dash', 'Show the horizontal pointer guide'],
      ['center', 'Center on Marker', 'target', 'Center the viewport on the marker'],
    ],
    [
      ['freeze', 'Freeze', 'debug-pause', 'Freeze or resume acquisition'],
      ['export', 'Export', 'export', 'Save a report or table'],
    ],
  ];
  class XyStrokeBatch {
    constructor(ctx, zoomPreview = false) {
      this.ctx = ctx;
      // Fractional device scales give thin strokes different edge coverage
      // from filled pixel cells, particularly when the window is zoomed out.
      this.usePaths = zoomPreview || Number.isInteger(ctx.getTransform().a);
      this.dashPhase = -1;
      if (this.usePaths) {
        ctx.lineWidth = 1;
        ctx.lineCap = 'butt';
        ctx.setLineDash([]);
      }
    }
    setStyle(colour, dashPhase = -1) {
      if (colour === this.colour && dashPhase === this.dashPhase) return;
      const ctx = this.ctx;
      if (this.usePaths) {
        this.flush();
        ctx.beginPath();
        ctx.strokeStyle = colour;
        if (this.dashPhase !== dashPhase) {
          if (dashPhase < 0 || this.dashPhase < 0) ctx.setLineDash(dashPhase < 0 ? [] : [4, 3]);
          if (dashPhase >= 0) ctx.lineDashOffset = dashPhase;
        }
      } else ctx.fillStyle = colour;
      this.colour = colour;
      this.dashPhase = dashPhase;
    }
    vertical(x, top, bottom, colour) {
      this.setStyle(colour);
      if (this.usePaths) {
        this.ctx.moveTo(x + 0.5, top);
        this.ctx.lineTo(x + 0.5, bottom + 1);
      } else this.ctx.fillRect(x, top, 1, bottom - top + 1);
    }
    slope(x1, y1, x2, y2, colour, left, right) {
      if (right <= left) return;
      this.setStyle(colour);
      const y = x => y1 + (y2 - y1) * ((x - x1) / (x2 - x1));
      this.ctx.moveTo(left + 0.5, y(left) + 0.5);
      this.ctx.lineTo(right + 0.5, y(right) + 0.5);
    }
    horizontal(left, end, y, colour, dashed = false) {
      this.setStyle(colour, dashed ? left % 7 : -1);
      if (this.usePaths) {
        this.ctx.moveTo(left, y + 0.5);
        this.ctx.lineTo(end, y + 0.5);
      } else if (dashed) {
        for (let x = left - (left % 7); x < end; x += 7) {
          const first = Math.max(x, left), last = Math.min(x + 4, end);
          if (last > first) this.ctx.fillRect(first, y, last - first, 1);
        }
      } else this.ctx.fillRect(left, y, end - left, 1);
    }
    flush() {
      if (this.usePaths && this.colour !== undefined) this.ctx.stroke();
    }
  }
  class XyGraphRenderer extends TimelineRenderer {
    draw(ctx, block, width, height, palette, track) {
      this.viewer.drawXY(ctx, block, this.signalId, width, height, palette, track);
    }
  }
  class AnalysisRenderer extends TimelineRenderer {
    draw(ctx, block, width, height, palette) {
      const viewer = this.viewer, view = viewer.signalMap.get(this.signalId);
      const def = analysisViews.definitions.get(view.view);
      if (!def) return;
      def.draw({ctx, block, width, height, palette, marker: viewer.marker, floating: !!viewer.options.focused,
        toX: time => (time-viewer.start)*viewer.w/viewer.span,
        units: view.inputs.map(id => viewer.signalMap.get(id)?.unit || '')});
    }
  }
  class ItemRenderer extends TimelineRenderer {
    draw(ctx, block, width, height, palette, track) {
      this.viewer.drawItems(ctx, block, this.signalId, width, height, palette, this.format, track);
    }
  }
  class TagRenderer extends ItemRenderer {
    get format() {
      return 'tags';
    }
  }
  class SliceRenderer extends ItemRenderer {
    get format() {
      return 'slices';
    }
  }
  class FilmstripRenderer extends ItemRenderer {
    get format() {
      return 'filmstrip';
    }
  }
  const rendererTypes = new Map([
    ['xy', XyGraphRenderer],
    ['tags', TagRenderer],
    ['slices', SliceRenderer],
    ['filmstrip', FilmstripRenderer],
  ]);
  const customDecoders = new Map();
  function registerRenderer(name, renderer, decoder) {
    if (typeof name !== 'string' || typeof renderer !== 'function' || typeof decoder !== 'function')
      throw new TypeError('Expected a named renderer and decoder.');
    rendererTypes.set(name, rendererClass(renderer));
    customDecoders.set(name, decoder);
  }

  // Decode bounded chunks ahead of playback. The worker owns the session clock and green marker.
  class AudioOutput {
    constructor(viewer, streamId) {
      this.viewer = viewer;
      this.streamId = streamId;
      this.unitsPerSecond = 1e9 / (timeUnits[viewer.unit] || 1);
      this.context = new AudioContext();
      this.ready = this.context.resume();
      this.closed = false;
    }
    async read(start) {
      const end = Math.min(this.end, start + this.unitsPerSecond);
      const media = await this.viewer.call('media', {
        streamId: this.streamId,
        time: start,
        action: 'audio',
        end,
      });
      if (this.closed || media === null) return null;
      if (!media || !/^data:audio\/[^;]+;base64,/.test(media.src) ||
          !finite(media.start) || !finite(media.end) || Math.min(end, media.end) <= Math.max(start, media.start))
        throw new Error('Invalid audio segment.');
      const raw = atob(media.src.slice(media.src.indexOf(',') + 1));
      const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
      // Browser WAV decoders reject sensor rates below the Web Audio range.
      // Change only the disposable decoding copy, then compensate on the source node.
      let scale = 1;
      if (bytes.length >= 44 && raw.startsWith('RIFF') && raw.slice(8, 16) === 'WAVEfmt ') {
        const header = new DataView(bytes.buffer);
        const encoding = header.getUint16(20, true), rate = header.getUint32(24, true);
        const align = header.getUint16(32, true);
        if ((encoding === 1 || encoding === 3) && rate > 0 && rate < 8000 && align > 0) {
          scale = rate / 8000;
          header.setUint32(24, 8000, true);
          header.setUint32(28, 8000 * align, true);
        }
      }
      const buffer = await this.context.decodeAudioData(bytes.buffer);
      return { buffer, scale, start: media.start, end: Math.min(end, media.end) };
    }
    async prepare(start, end) {
      this.start = start;
      this.end = end;
      this.first = await this.read(start);
      return this.first !== null;
    }
    startOutput(confirmedTime, rate) {
      if (this.closed || !this.first) return;
      this.rate = finite(rate) && rate > 0 ? rate : 1;
      this.clockUnitsPerSecond = this.unitsPerSecond * this.rate;
      this.anchor = this.context.currentTime - (confirmedTime - this.start) / this.clockUnitsPerSecond;
      this.schedule(this.first, this.start);
      this.next = this.first.end;
      this.first = null;
      const fill = async () => {
        if (this.closed || this.next >= this.end) return;
        try {
          const now = this.start + (this.context.currentTime - this.anchor) * this.clockUnitsPerSecond;
          while (!this.closed && this.next < this.end && this.next - now < this.clockUnitsPerSecond * 1.5) {
            const wanted = Math.max(this.next, Math.min(this.end, now));
            if (wanted >= this.end) break;
            const chunk = await this.read(wanted);
            if (this.closed) return;
            if (chunk === null) {
              this.exhausted = true;
              this.stopWhenDrained();
              return;
            }
            this.schedule(chunk, wanted);
            this.next = chunk.end;
          }
          if (!this.closed) this.timer = setTimeout(fill, 120);
        } catch (error) {
          if (!this.closed) {
            this.viewer.setStatus(error.message);
            this.viewer.togglePlayback({ id: this.streamId }, 'pause');
          }
        }
      };
      fill();
    }
    stopWhenDrained() {
      if (this.exhausted && !this.lastNode && !this.closed && this.viewer.audio === this)
        this.viewer.togglePlayback({ id: this.streamId }, 'stop', this.next);
    }
    schedule(chunk, wanted) {
      wanted = Math.max(wanted, chunk.start);
      const expected = this.anchor + (wanted - this.start) / this.clockUnitsPerSecond;
      const when = Math.max(expected, this.context.currentTime);
      const scale = chunk.scale ?? 1;
      const offset = scale * Math.max(0, (wanted - chunk.start) / this.unitsPerSecond + (when - expected) * this.rate);
      const duration = Math.min(
        chunk.buffer.duration - offset,
        scale * (chunk.end - chunk.start) / this.unitsPerSecond - offset,
      );
      if (duration <= 0) return;
      const node = this.context.createBufferSource();
      node.buffer = chunk.buffer;
      node.playbackRate.value = this.rate * scale;
      node.connect(this.context.destination);
      this.lastNode = node;
      node.onended = () => {
        node.disconnect();
        if (this.lastNode === node) {
          this.lastNode = null;
          this.stopWhenDrained();
        }
      };
      node.start(when, offset, duration);
    }
    dispose() {
      if (this.closed) return;
      this.closed = true;
      clearTimeout(this.timer);
      this.context.close().catch(() => {});
    }
  }
  class ViewerToolbar extends ViewerObject {
    constructor(viewer) {
      super(viewer, 'toolbar');
      this.el = element('div', 'sv-toolbar');
      this.el.setAttribute('role', 'toolbar');
      this.el.setAttribute('aria-label', 'Viewer commands');
    }
    update() {
      const viewer = this.viewer;
      this.releaseListeners();
      this.el.replaceChildren();
      const actions = element('div', 'sv-toolbar-actions');
      this.el.append(actions);
      viewer.buttons = new Map();
      const blockGroups = [
        groups[1].slice(0, 3),
        [['first', 'First Block', 'debug-step-back', 'Select the earliest displayed block'],
          ...groups[2].slice(0, 2),
          ['last', 'Last Block', 'debug-step-over', 'Select the latest displayed block']],
      ];
      for (const list of viewer.options.blockLayout ? blockGroups : groups) {
        const shown = list.filter((a) => (viewer.options.blockLayout || viewer.visibleActions.has(a[0])) && viewer.available(a[0]));
        if (!shown.length) continue;
        const g = element('div', 'sv-toolgroup');
        actions.append(g);
        for (const [id, label, icon, help] of shown) {
          const paused = id === 'pauseUpdates' && viewer.viewportUpdatesPaused;
          const b = iconButton(paused ? 'debug-continue' : icon,
            paused ? 'Resume Viewport Updates — Load the current view' : label + ' — ' + help,
            (e) => viewer.action(id, e.currentTarget), this);
          if (id === 'first' || id === 'last') {
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('width', '16');
            svg.setAttribute('height', '16');
            const path = document.createElementNS(svg.namespaceURI, 'path');
            path.setAttribute('d', 'M3 2v12M13 3L6 8l7 5z');
            path.setAttribute('stroke', 'currentColor');
            path.setAttribute('fill', 'none');
            if (id === 'last') path.setAttribute('transform', 'translate(16 0) scale(-1 1)');
            svg.append(path);
            b.replaceChildren(svg);
          }
          if (id === 'pauseUpdates') b.setAttribute('aria-pressed', !!paused);
          if (id in viewer.flags) b.setAttribute('aria-pressed', !!viewer.flags[id]);
          viewer.buttons.set(id, b);
          g.append(b);
        }
      }
      if (viewer.options.blockLayout) {
        const { onBlockAction, presentation } = viewer.options;
        if (onBlockAction) {
          const add = iconButton('new-file', 'Add Data Tag File — Create global recording tags',
            () => onBlockAction({type:'createTags'}), this);
          add.disabled = !!presentation?.global || !Object.values(presentation?.streams || {}).some(s => s.name);
          actions.append(add);
        }
        if (viewer.annotations?.warnings.length) {
          const text = viewer.annotations.warnings.join('\n');
          const warning = element('span', 'codicon codicon-warning');
          warning.title = text;
          warning.setAttribute('aria-label', text);
          warning.style.marginLeft = 'auto';
          this.el.append(warning);
          if (text !== viewer.lastWarnings) onBlockAction?.({type:'warning', text});
          viewer.lastWarnings = text;
        } else viewer.lastWarnings = '';
        return;
      }
      viewer.config = iconButton('ellipsis', 'Configure Toolbar — Choose visible commands',
        e => viewer.menuConfig(e.currentTarget), this);
      viewer.config.classList.add('sv-config');
      viewer.config.setAttribute('aria-haspopup', 'menu');
      this.el.append(viewer.config);
    }
  }

  function updateText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  class ViewerStatus extends ViewerObject {
    constructor(viewer) {
      super(viewer, 'status');
      this.el = element('div', 'sv-status');
      this.statLabel = element('span');
      this.statRange = element('span');
      this.statTime = element('span');
      this.statMsg = element('span', 'sv-status-message');
      this.statMsg.setAttribute('role', 'status');
      this.el.append(this.statLabel, this.statRange, this.statTime, this.statMsg);
    }
    update() {
      const viewer = this.viewer;
      updateText(this.statLabel,
        viewer.catalogue.label != null
          ? 'Recording ' + viewer.catalogue.label
          : viewer.catalogue.title || viewer.options.title || '');
      updateText(this.statRange,
        timeText(viewer.start, viewer.unit) + ' – ' + timeText(viewer.start + viewer.span, viewer.unit));
      const selected = viewer.details.get(viewer.activeStream || viewer.panels?.keys().next().value);
      updateText(this.statTime,
        'Cursor ' +
        timeText(viewer.marker, viewer.unit) +
        (selected?.timeslot != null ? ' · slot ' + selected.timeslot : ''));
      updateText(this.statMsg, viewer.activity);
      if (this.statMsg.title !== viewer.activity) this.statMsg.title = viewer.activity;
    }
  }

  class TimelineRuler extends ViewerObject {
    constructor(viewer) {
      super(viewer, 'ruler');
      this.row = element('div', 'sv-ruler-row sv-grid');
      this.title = element('span', 'sv-ruler-title');
      this.canvas = element('canvas', 'sv-ruler');
      this.canvas.setAttribute('aria-label', 'Time ruler');
      this.row.append(this.title, this.canvas);
    }
    draw(palette, dt) {
      const viewer = this.viewer, unit = viewer.unit;
      const block = viewer.options?.blockLayout;
      const precise = block && viewer.filteredStreams().some(s => !Number.isInteger(1000 / (s.tickFrequency || 1000)));
      const step = division(Math.max((viewer.span * 105) / viewer.w, block ? (precise ? 1e-6 : 1e-3) : 0), unit);
      const format = time => block ? blockTimeText(time, precise) : timeText(time, unit);
      updateText(this.title, block ? format(viewer.start) + ' – ' + format(viewer.start + viewer.span) +
        '\nMarker ' + format(viewer.marker) + '  Cursor ' + format(viewer.hover) : format(step) + ' / div');
      const ticks = [];
      const first = Math.ceil(viewer.start / step);
      for (let i = 0; i < 500; i++) {
        const t = (first + i) * step,
          x = (t - viewer.start) / dt;
        if (x > viewer.w) break;
        ticks.push({ t, x });
      }
      const ruler = snapCanvas(this.canvas);
      if (ruler) {
        const { ctx, h } = ruler;
        ctx.font = '11px ' + palette.font;
        for (const { x, t } of ticks) {
          ctx.fillStyle = palette.border;
          ctx.fillRect(Math.floor(x), h - 6, 1, 6);
          ctx.fillStyle = palette.muted;
          ctx.fillText(format(t), x + 3, h - 9);
        }
        viewer.drawCursors(ctx, viewer.w, h, null);
      }
      return ticks;
    }
  }

  class Viewer extends ViewerObject {
    constructor(root, options) {
      super(null, 'viewer');
      this.rowObjects = [];
      this.panels = new Map();
      this.root = root;
      this.options = options;
      this.waveformRowIds = new Set();
      if (options.waveformRows !== undefined && !Array.isArray(options.waveformRows))
        throw new TypeError('waveformRows must be an array of signal IDs');
      for (const id of options.waveformRows || []) this.addWaveform(id);
      this.origin = 0;
      this.start = 0;
      this.span = 1e9;
      this.initialFit = true;
      this.initialView = options.viewState;
      this.shownViews = new Set(options.viewState?.shownViews || []);
      this.timeSlotOverlays = overlaySelection(options.viewState?.timeSlotOverlays);
      this.timeSlotHighlights = new Map();
      this.timeSlotActions = new Map();
      this.refreshDefinitions = () => {
        if (this.opened) this.applyCatalogue(this.catalogue, false);
      };
      analysisViews.listeners.add(this.refreshDefinitions);
      this.restoreScroll = options.viewState?.scrollTop;
      this.restoreFocus = options.viewState?.focus;
      this.lastScrollTop = 0;
      this.unit = 'ns';
      this.w = 1;
      this.revision = 1;
      this.nextId = 0;
      this.life = 0;
      this.pending = new Map();
      this.catalogue = { streams: [], signals: [], tree: [] };
      this.views = new Map();
      this.renderers = new Map();
      this.requests = new Map();
      this.activeSignals = new Map();
      this.activeScopes = new Map();
      this.signatures = new Map();
      this.signalMap = new Map();
      this.blocks = new Map();
      this.ranges = new Map();
      this.details = new Map();
      this.markerValues = new Map();
      this.pendingFilmstrips = new Map();
      this.names = new Map([
        [1, 'xy'],
        [2, 'tags'],
        [3, 'slices'],
        [4, 'filmstrip'],
      ]);
      this.selection = new Map();
      this.fieldSelection = new Map();
      this.expansion = new Map();
      this.heights = new Map();
      this.scales = new Map();
      this.scaleHistory = new Map();
      this.drawModes = new Map();
      this.order = new Map();
      this.streamOrder = new Map();
      this.colours = new Map();
      this.signalModes = new Map();
      this.visibleActions = new Set(options.visibleActions || defaultActions);
      this.flags = { cursor: true, marker: true, labels: true, snap: false, guides: false, freeze: false };
      this.restoreLayers(options.viewState?.timelineLayers);
      this.tracks = [];
      this.navigationTracks = new WeakMap();
      this.detailJobs = new Map();
      this.floatStreams = new Set();
      this.frameWindows = new Set();
      this.activity = 'Opening recording…';
      this.side = Math.max(120, Math.round((root.clientWidth || 1024) / 8));
      this.createLayout();
      this.connect();
    }
    createLayout() {
      const r = this.root;
      r.replaceChildren();
      r.classList.add('sv-root');
      r.tabIndex = 0;
      r.style.setProperty('--sv-side', this.side + 'px');
      this.commandBar = new ViewerToolbar(this);
      this.toolbar = this.commandBar.el;
      this.timeRuler = new TimelineRuler(this);
      this.rulerRow = this.timeRuler.row;
      this.rulerTitle = this.timeRuler.title;
      this.ruler = this.timeRuler.canvas;
      this.scroll = element('div', 'sv-scroll');
      this.body = element('div', 'sv-body');
      this.scroll.append(this.body);
      this.statusBar = new ViewerStatus(this);
      this.status = this.statusBar.el;
      this.split = element('div', 'sv-split');
      this.split.tabIndex = 0;
      this.split.setAttribute('role', 'separator');
      this.split.setAttribute('aria-orientation', 'vertical');
      this.split.setAttribute('aria-label', 'Sidebar width');
      this.listen(this.split, 'keydown', e => {
        if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
          e.stopPropagation();
          this.resizeSide(this.side + (e.key === 'ArrowLeft' ? -8 : 8));
        }
      });
      this.listen(this.split, 'pointerdown', e =>
        this.drag(e, ev => this.resizeSide(ev.clientX - r.getBoundingClientRect().left)));
      if (this.options.blockLayout) this.rulerRow.classList.add('sv-block-ruler');
      const bottom = this.options.rulerPosition !== 'top';
      r.append(
        this.toolbar,
        ...(bottom ? [this.scroll, this.rulerRow] : [this.rulerRow, this.scroll]),
        this.status,
        this.split,
      );
      if (this.options.statusBar === false) {
        this.status.hidden = true;
        this.split.style.bottom = '0';
      }
      this.toolbarLayout();
      this.listen(r, 'pointerdown', () => { this.timelineContextGesture = false; }, { capture: true });
      this.listen(r, 'contextmenu', (e) => {
        if (e.defaultPrevented || (e.button === 2 && this.timelineContextGesture)) {
          e.preventDefault();
          return;
        }
        if (!e.target.closest('.sv-scroll,.sv-ruler-row') || e.target.closest('.sv-grip')) return;
        const cell = e.target.closest('.sv-left,.sv-cell,.sv-ruler-title');
        if (!cell && (e.clientX < r.getBoundingClientRect().left || e.clientX >= this.ruler.getBoundingClientRect().left)) return;
        e.preventDefault();
        const id = e.target.closest('[data-signal],[data-track]')?.dataset;
        const signalId = id?.signal || id?.track || cell?.dataset.signal;
        const panel = this.panels?.get(e.target.closest('[data-stream]')?.dataset.stream);
        const anchor = cell || this.rulerTitle;
        this.contextPoint = {left:e.clientX, bottom:e.clientY};
        if (signalId && this.signalMap.has(signalId)) this.signalMenu(anchor, signalId);
        else if (panel) this.groupMenu(anchor, panel);
        else this.popup(anchor, this.sidebarActions());
        this.contextPoint = null;
      });
      this.bindTimeline(this.ruler);
      this.bindTimeline(this.scroll);
      this.bindTimelineWheel();
      this.listen(this.scroll,
        'scroll',
        () => {
          if (this.scroll.scrollTop !== this.lastScrollTop) {
            this.lastScrollTop = this.scroll.scrollTop;
            this.restoreScroll = undefined;
            this.rememberView();
          }
          this.queueDraw();
          this.refreshViewport(false);
        },
        { passive: true },
      );
      this.windowResize = new ResizeObserver(() => {
        if (this.ruler.clientWidth !== this.w) this.geometry();
        else {
          this.queueDraw();
          this.refreshViewport(false);
        }
        if (this.menu) this.positionMenu(this.menu, this.menuAnchor, this.menuPoint);
      });
      this.windowResize.observe(r);
      this.windowResize.observe(this.ruler);
      // VS Code updates these attributes and the theme's CSS variables together.
      this.themeObserver = new MutationObserver(() => this.queueDraw());
      this.themeObserver.observe(document.body, {
        attributeFilter: ['data-vscode-theme-id', 'data-vscode-theme-kind'],
      });
      this.listen(r, 'keydown', e => this.keydown(e));
      const shiftChanged = e => {
        if (e.key === 'Shift') this.updatePointerSnap(e.shiftKey);
      };
      this.listen(document, 'keydown', shiftChanged);
      this.listen(document, 'keyup', shiftChanged);
      this.listen(document, 'pointerdown', e => {
        if (this.menu && !this.menu.contains(e.target) && (this.menuPoint || !this.menuAnchor?.contains(e.target)))
          this.closeMenu();
      }, { capture: true });
      this.statusLayout();
    }
    handleCommand(m) {
      if (m?.type === 'mediaControl') {
        const st = this.streams().find(s => s.id === m.streamId);
        if (st && ['play', 'pause'].includes(m.action)) return this.togglePlayback(st, m.action, m.time);
      } else if (m?.type === 'addTagFile') {
        return this.call('addTagFile', m.streamId ? {streamId: m.streamId} : {}).catch(err => this.setStatus(err.message));
      } else if (m?.type === 'exportRequest') {
        this.post('export', {format: m.format, ...this.exportSelection()});
      }
    }
    sendUiEvent(name, params) {
      if (this.uiEventVersion === UI_EVENT_VERSION && this.sessionId) return this.sessionEvents.send(uiEvent(this.sessionId, name, params));
      return false;
    }
    connect() {
      const myLife = ++this.life;
      let sock;
      try {
        sock = this.options.transport
          ? typeof this.options.transport === 'function'
            ? this.options.transport()
            : this.options.transport
          : new WebSocket(this.options.endpoint || this.options.url);
      } catch (error) {
        this.setStatus(error.message);
        return;
      }
      this.socket = sock;
      sock.binaryType = 'arraybuffer';
      const sendRegister = () => {
        if (this.life === myLife)
          this.send({
            type: 'register',
            version: '1.0', uiEventVersion: UI_EVENT_VERSION, eventFlow: EVENT_FLOW_VERSION,
            sourceId: this.options.sourceId,
            token: this.options.token,
          });
      };
      sock.onopen = sendRegister;
      if (sock.readyState === 1) queueMicrotask(sendRegister);
      sock.onmessage = (e) => {
        if (this.life !== myLife) return;
        try {
          if (typeof e.data === 'string') this.message(JSON.parse(e.data));
          else if (e.data instanceof ArrayBuffer) this.binary(e.data);
          else if (e.data?.type) this.message(e.data);
        } catch (error) {
          this.setStatus(error.message);
        }
      };
      sock.onclose = () => {
        if (this.life !== myLife) return;
        this.clearViewportSendRetry();
        this.sessionId = null;
        this.timeSlotActions.clear();
        this.timeSlotHighlights.clear();
        this.queueDraw();
        this.sessionEvents?.close();
        this.clearTimelineHover();
        this.markerValues.clear();
        this.requests.clear();
        this.activeSignals.clear();
        this.activeScopes.clear();
        this.signatures.clear();
        for (const p of this.pending.values()) p.reject(new Error('Worker disconnected'));
        this.pending.clear();
        this.resetPlayback();
        this.setStatus('Disconnected');
        if (!this.options.transport) this.reconnect = setTimeout(() => this.connect(), 1250);
      };
      sock.onerror = () => {
        if (this.life === myLife) this.setStatus('Connection failed');
      };
    }
    send(value) {
      if (this.socket?.readyState !== 1) return false;
      const text = JSON.stringify(value);
      try {
        return this.socket.send(text) !== false;
      } catch {
        return false;
      }
    }
    call(method, params = {}) {
      if (!this.sessionId) return Promise.reject(new Error('Recording is opening'));
      const requestId = ++this.nextId;
      return new Promise((resolve, reject) => {
        this.pending.set(requestId, { resolve, reject, method });
        if (
          !this.send({ type: 'call', version: '1.0', sessionId: this.sessionId, requestId, method, params })
        ) {
          this.pending.delete(requestId);
          reject(new Error('Worker disconnected'));
        }
      });
    }
    message(m) {
      if (m.type === 'registered') {
        this.clearViewportSendRetry();
        this.viewportUpdatesPaused = false;
        this.timeSlotActions.clear();
        this.timeSlotHighlights.clear();
        this.activeTimeSlotScope = undefined;
        this.resetPlayback();
        this.clearTimelineHover();
        this.markerValues.clear();
        this.sessionId = m.sessionId;
        this.uiEventVersion = m.uiEventVersion;
        this.sessionEvents?.close();
        this.sessionEvents = new SessionEvents({
          sessionId: m.sessionId, direction: 'toGui', flow: this.uiEventVersion === UI_EVENT_VERSION && m.eventFlow,
          write: message => this.send(message),
          handle: message => message.type === 'uiEvent'
            ? this.uiEventVersion === UI_EVENT_VERSION && this.handleCommand({ ...message.params, type: message.name })
            : this.sessionMessage(message),
          onError: error => this.setStatus(error.message),
        });
        this.sourceId = m.sourceId;
        this.catalogueRevision = m.catalogueRevision ?? 0;
        this.dataRevision = m.dataRevision;
        this.nextId = 0;
        this.requests.clear();
        this.activeSignals.clear();
        this.activeScopes.clear();
        this.signatures.clear();
        this.ranges.clear();
        this.clearFilmstrips();
        this.blocks.clear();
        this.applyCatalogue(m.catalogue, true);
        return;
      }
      if (m.sessionId && m.sessionId !== this.sessionId) return;
      if (!this.sessionEvents?.receive(m)) this.sessionMessage(m);
    }
    sessionMessage(m) {
      if (m.type === 'catalogue' && m.catalogueRevision != null) {
        if (m.catalogueRevision <= this.catalogueRevision) return;
        this.catalogueRevision = m.catalogueRevision;
      }
      if ((m.type === 'catalogue' || m.type === 'data') && m.dataRevision != null)
        this.dataRevision = m.dataRevision;
      if (m.type === 'catalogue') this.applyCatalogue(m.catalogue, false);
      else if (m.type === 'data') {
        if (m.range && finite(m.range.start) && finite(m.range.end)) {
          this.catalogue.range = m.range;
          this.fitInitialRange(m.range, this.catalogue.loading);
          this.statusLayout();
        }
        this.refreshViewport();
      } else if (m.type === 'playback') {
        this.playback(m);
      } else if (m.type === 'result' || m.type === 'error') {
        const p = this.pending.get(m.requestId);
        if (!p) {
          if (m.type === 'error') this.setStatus(m.message || 'Worker error');
          return;
        }
        this.pending.delete(m.requestId);
        if (m.type === 'error') p.reject(Object.assign(new Error(m.message || 'Worker error'), { code: m.code }));
        else p.resolve(m.result);
      } else if (m.type === 'viewportError') {
        this.viewportError(m);
      }
    }
    viewportError(m) {
      const r = this.requests.get(m.requestId);
      if (!r || r.viewportRevision !== m.viewportRevision) return;
      const wholeRequest = m.kind === 'request' && m.targetId === 0;
      const markFailed = (kind, id) => {
        if (!wholeRequest && (m.kind !== kind || m.targetId !== id)) return false;
        const key = kind + ':' + id;
        if (r.done.has(key)) return false;
        r.done.add(key);
        return true;
      };
      const canRetry = key => m.code === 'readFailed' && !r.retried.has(key);
      const affectedScopes = new Set();
      let retry = false, terminal = false;
      for (const scope of r.rangeScopeIds) {
        if (!markFailed('ranges', scope) || r.viewportRevision !== this.revision) continue;
        affectedScopes.add(scope);
        const active = this.activeScopes.get(scope);
        if (active?.requestId === r.requestId) {
          active.requestId = canRetry(scope) ? retryRead : null;
          if (active.requestId === retryRead) retry = true;
          else terminal = true;
        }
      }
      for (const t of r.traces) {
        const graphFailed = markFailed('graph', t.traceId);
        if (this.activeSignals.get(t.signalId) !== r.requestId || r.viewportRevision !== this.revision) continue;
        const scopes = this.signalMap.get(t.signalId)?.rangeScopeIds || [];
        // A lane and its overlays must come from the same request and snapshot.
        const failedScopes = scopes.filter(scope => affectedScopes.has(scope));
        if ((graphFailed && canRetry(t.signalId)) || failedScopes.some(canRetry)) {
          this.activeSignals.set(t.signalId, retryRead);
          retry = true;
        } else if (graphFailed || failedScopes.length) {
          if (graphFailed) this.activeSignals.set(t.signalId, null);
          terminal = true;
        }
      }
      this.finishRequest(r);
      if (terminal) this.setStatus(m.message || m.code);
      if (retry) this.refreshViewport(false);
    }
    finishRequest(r) {
      if (r.done.size === r.traces.length + r.rangeScopeIds.length) this.requests.delete(r.requestId);
    }
    binary(buffer) {
      if (buffer.byteLength < 32) {
        this.requests.clear();
        throw new Error('Truncated viewport response');
      }
      const h = new DataView(buffer),
        r = this.requests.get(h.getUint32(16, true));
      if (!r || h.getUint32(12, true) !== this.sessionId || h.getUint32(24, true) !== r.viewportRevision)
        return;
      const kind = h.getUint8(10),
        target = h.getUint32(20, true),
        key = (kind === 1 ? 'graph' : 'ranges') + ':' + target;
      if (
        r.done.has(key) ||
        (kind === 1 && !r.targets.has(target)) ||
        (kind === 2 && !r.rangeScopeIds.includes(target))
      )
        return;
      r.done.add(key);
      try {
        const entry = r.targets.get(target);
        if (kind === 1 && this.activeSignals.get(entry.signalId) !== r.requestId) return;
        const film = kind === 1 && this.names.get(entry.graphType) === 'filmstrip';
        if (film && r.viewportRevision !== this.revision) return;
        const block = decodeBlock(buffer, r, this.names, entry);
        if (r.dataRevision != null && r.dataRevision !== block.dataRevision)
          throw new Error('Conflicting source revision');
        r.dataRevision = block.dataRevision;
        block.requestId = r.requestId;
        if (kind === 1) {
          const previous = this.blocks.get(entry.signalId);
          if (block.points?.length === 0 && block.min === block.max && previous?.min < previous?.max) {
            block.min = previous.min;
            block.max = previous.max;
          }
          block.scopes = r.scopes;
          if (film) this.prepareFilmstrip(entry.signalId, block);
          else this.blocks.set(entry.signalId, block);
        } else {
          r.scopes.set(target, block);
          if (this.activeScopes?.get(target)?.requestId === r.requestId && r.viewportRevision === this.revision)
            this.ranges.set(target, block);
        }
        this.queueDraw();
      } finally {
        this.finishRequest(r);
      }
    }
    applyCatalogue(cat, initial) {
      if (!cat) return;
      const scopes = new Map((cat.rangeScopes || []).map(scope => [scope.id, scope]));
      const retiredScopes = new Set();
      for (const previous of this.catalogue.rangeScopes || []) {
        const scope = scopes.get(previous.id);
        if (scope && scope.scope === previous.scope && scope.streamId === previous.streamId &&
            scope.signalId === previous.signalId && scope.blockTimeSlots === previous.blockTimeSlots &&
            scope.infoLane?.id === previous.infoLane?.id)
          continue;
        this.activeScopes.delete(previous.id);
        this.ranges.delete(previous.id);
        retiredScopes.add(previous.id);
      }
      this.catalogue = cat;
      const streams = this.streams();
      const groupIds = new Set(streams.map(st => st.id));
      for (const state of [this.timeSlotHighlights, this.timeSlotActions]) {
        for (const [groupId, slot] of state) {
          if (!groupIds.has(groupId) || retiredScopes.has(slot.scopeId)) state.delete(groupId);
        }
      }
      this.unit = cat.unit || 'ns';
      if (typeof cat.frozen === 'boolean') this.flags.freeze = cat.frozen;
      for (const entry of cat.graphTypes || []) {
        if (Number.isInteger(entry.handle) && typeof entry.name === 'string')
          this.names.set(
            entry.handle,
            { XyGraph: 'xy', Tags: 'tags', Slices: 'slices', Filmstrip: 'filmstrip' }[entry.name] ||
              entry.name,
          );
      }
      this.views = analysisViews.presentations(
        { ...cat, streams },
        m => this.setStatus(m),
        this.options.focused,
      );
      const previousSignals = this.signalMap;
      this.signalMap = new Map((cat.signals || []).map((s) => [s.id, s]));
      for (const [id, view] of this.views) this.signalMap.set(id, view);
      for (const [id, previous] of previousSignals) {
        const signal = this.signalMap.get(id);
        if (
          !signal ||
          signal.graphType !== previous.graphType ||
          signal.streamId !== previous.streamId ||
          String(signal.rangeScopeIds) !== String(previous.rangeScopeIds)
        ) {
          this.activeSignals.delete(id);
          releaseFilmImages(this.pendingFilmstrips.get(id));
          this.pendingFilmstrips.delete(id);
          releaseFilmImages(this.blocks.get(id));
          this.blocks.delete(id);
        }
      }
      let newChoices = false;
      for (const [i, s] of (cat.signals || []).entries()) {
        if (!s.infoOnly && !this.fieldSelection.has(s.id)) {
          this.fieldSelection.set(s.id, this.savedChoice('signals', s.id, !(s.hidden || this.options.presentation?.streams?.[s.streamId]?.hidden.includes(s.fieldName))));
          newChoices = true;
        }
        if (!this.colours.has(s.id)) this.colours.set(s.id, s.color || colours[i % colours.length]);
      }
      for (const stream of cat.streams || [])
        if (!this.selection.has(stream.id)) {
          this.selection.set(stream.id, this.savedChoice('streams', stream.id, this.options.presentation?.streams?.[stream.id]?.visible ?? !stream.hidden));
          newChoices = true;
        }
      if (newChoices && (this.options?.hostEvents || this.options?.onPanelChoices)) {
        const choices = this.viewChoices();
        if (this.options.hostEvents) this.sendUiEvent('panelChoices', choices);
        this.options.onPanelChoices?.(choices);
      }
      for (const id of this.blocks.keys()) if (!this.signalMap.has(id)) this.blocks.delete(id);
      for (const [id, renderer] of this.renderers) {
        const signal = this.signalMap.get(id);
        if (!signal || renderer.constructor !== this.rendererType(signal)) {
          this.retireRenderer(id);
        }
      }
      for (const signal of this.signalMap.values()) {
        const Renderer = this.rendererType(signal);
        if (Renderer && !this.renderers.has(signal.id))
          this.renderers.set(signal.id, new Renderer(this, signal.id));
      }
      const saved = this.initialView;
      if (saved && saved.unit === this.unit && finite(saved.start) && finite(saved.span) &&
          saved.span > 0 && finite(saved.start + saved.span)) {
        this.initialFit = false;
        this.start = saved.start;
        this.span = saved.span;
        this.marker = saved.start;
      }
      if (saved?.unit === this.unit && finite(saved.cursor)) {
        this.marker = saved.cursor;
        this.markerPositionSet = true;
      }
      this.initialView = undefined;
      this.fitInitialRange(cat.range, cat.loading);
      this.opened = true;
      this.activity =
        (cat.diagnostics || []).map((d) => (typeof d === 'string' ? d : d.message)).join(' · ') || 'Ready';
      if (!cat.loading && this.restoreFocus) {
        const {stream, signal, lane} = this.restoreFocus;
        this.setSelection(stream, signal, lane);
        this.restoreFocus = undefined;
      }
      this.renderRows();
      if (!cat.loading && finite(this.restoreScroll)) {
        this.scroll.scrollTop = this.restoreScroll;
        this.lastScrollTop = this.scroll.scrollTop;
        this.restoreScroll = undefined;
      }
      this.toolbarLayout();
      this.geometry();
      if (!initial) this.refreshViewport();
      this.inspect();
      this.statusLayout();
      if (initial) {
        if (this.options.hostEvents) this.sendUiEvent('ready', {});
        this.options.onReady?.(this);
      }
    }
    retireRenderer(id) {
      const renderer = this.renderers.get(id);
      this.renderers.delete(id);
      try {
        renderer.dispose();
      } catch (error) {
        this.setStatus(error.message);
      }
    }
    rendererType(signal) {
      return signal.view ? AnalysisRenderer : rendererTypes.get(this.names.get(signal.graphType));
    }
    get waveformRows() {
      return [...this.waveformRowIds];
    }
    addWaveform(signalId) {
      return this.setWaveformRow(signalId, true);
    }
    removeWaveform(signalId) {
      return this.setWaveformRow(signalId, false);
    }
    setWaveformRow(signalId, dedicated) {
      if (typeof signalId !== 'string' || !signalId.length)
        throw new TypeError('Expected a nonempty waveform signal ID');
      if (this.disposed || this.waveformRowIds.has(signalId) === dedicated) return false;
      if (dedicated) this.waveformRowIds.add(signalId);
      else this.waveformRowIds.delete(signalId);
      const signal = this.signalMap?.get(signalId);
      if (this.opened && !this.options.focused && signal && this.names.get(signal.graphType) === 'xy') {
        this.renderRows();
        this.geometry();
        this.inspect();
      }
      return true;
    }
    setStatus(message) {
      this.activity = String(message || '');
      this.statusLayout();
    }
    statusLayout() {
      this.statusBar?.update();
    }
    resizeSide(n) {
      const min = Math.max(20, this.options.minimumSidebarWidth || 80);
      this.side = clamp(n, min, Math.max(min, this.root.clientWidth - 100));
      this.root.style.setProperty('--sv-side', this.side + 'px');
      this.geometry();
    }
    drag(e, move, end, button = 0, owner = this) {
      if (owner.disposed || e.button !== button) return;
      const lifetime = owner.eventSignal;
      e.preventDefault();
      const el = e.currentTarget;
      el.setPointerCapture(e.pointerId);
      let active = true;
      const m = (ev) => {
        if (ev.pointerId === e.pointerId) move(ev);
      };
      const cancel = () => finish();
      const up = ev => {
        if (ev.pointerId !== e.pointerId || (ev.type === 'lostpointercapture' && ev.target !== el)) return;
        finish(ev);
      };
      const finish = ev => {
        if (!active) return;
        active = false;
        lifetime.removeEventListener('abort', cancel);
        el.removeEventListener('pointermove', m);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        el.removeEventListener('lostpointercapture', up);
        try {
          el.releasePointerCapture(e.pointerId);
        } catch {}
        if (ev) end?.(ev);
      };
      lifetime.addEventListener('abort', cancel, { once: true });
      el.addEventListener('pointermove', m);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('lostpointercapture', up);
    }
    geometry() {
      this.root.style.setProperty(
        '--sv-scrollbar',
        Math.max(0, this.scroll.offsetWidth - this.scroll.clientWidth) + 'px',
      );
      const w = Math.max(1, this.ruler.clientWidth);
      if (this.w !== w) {
        this.revision++;
        this.w = w;
      }
      this.queueDraw();
      this.refreshViewport(false);
    }
    fitInitialRange(range, loading) {
      if (!this.initialFit || !range || !finite(range.start) || !finite(range.end)) return;
      if (!this.markerPositionSet && (!finite(this.marker) || this.marker === this.start)) this.marker = range.start;
      if (this.start !== range.start || this.span !== range.end - range.start) this.revision++;
      this.setBounds(range.start, range.end);
      if (!loading) this.initialFit = false;
    }
    setBounds(start, end) {
      if (!finite(start) || !finite(end)) return;
      this.start = start;
      this.span = Math.max(end - start, Math.max(1e-9, Math.abs(start) * Number.EPSILON * 32));
    }
    savedChoice(group, id, fallback) {
      const flags = this.options?.viewState?.[group];
      return flags && Object.hasOwn(flags, id) && typeof flags[id] === 'boolean' ? flags[id] : fallback;
    }
    viewChoices() {
      return { streams: Object.fromEntries(this.selection), signals: Object.fromEntries(this.fieldSelection) };
    }
    rememberView(choices = false) {
      if (!this.opened || (!this.options?.hostEvents && !this.options?.onViewState)) return;
      const state = { shownViews: [...(this.shownViews || [])], unit: this.unit, scrollTop: this.restoreScroll ?? this.scroll.scrollTop };
      state.timelineLayers = Object.fromEntries(this.layerOverrides || []);
      state.timeSlotOverlays = [...this.timeSlotOverlays];
      if (!this.initialFit) Object.assign(state, { start: this.start, span: this.span });
      if (finite(this.marker)) state.cursor = this.marker;
      if (this.activeStream)
        state.focus = { stream: this.activeStream, signal: this.activeSignal, lane: this.activeLaneSignal };
      if (choices) Object.assign(state, this.viewChoices());
      if (this.options.hostEvents) this.sendUiEvent('viewState', state);
      this.options.onViewState?.(state);
    }
    navigate(start, span, remember = true) {
      if (!finite(start) || !finite(span) || span <= 0) return;
      this.initialFit = false;
      this.start = start;
      this.span = clamp(span, Math.max(1e-6, Math.abs(start) * Number.EPSILON * 32), 1e24);
      this.revision++;
      this.queueDraw();
      this.refreshViewport();
      this.statusLayout();
      if (remember) this.rememberView();
    }
    zoom(factor, anchor = 0.5, remember = true) {
      const span = this.span / factor;
      this.navigate(this.start + (this.span - span) * anchor, span, remember);
    }
    exportSelection() {
      const focused = this.signalMap.get(this.options?.focused?.id);
      const signalIds = [...new Set(this.tracks.flatMap(t => t.ids.flatMap(id => this.signalMap.get(id)?.inputs || [id])))];
      const visibleStreams = this.visibleIds();
      const sourceStreams = new Set(signalIds.map(id => this.signalMap.get(id)?.streamId));
      return {
        streamIds: [...new Set([...visibleStreams, ...this.streams().filter(s => sourceStreams.has(s.id)).map(s => s.id)])],
        visibleStreams,
        visibleSignals: focused
          ? (focused.view ? [] : [focused.id])
          : [...this.fieldSelection].filter(([,on])=>on).map(([id])=>id),
        signalIds,
        shownViews: focused?.view ? [focused.id] : [...(this.shownViews || [])],
        waveformRows: this.waveformRows,
        timelineLayers: Object.fromEntries(this.layerOverrides || []),
        timeSlotOverlays: [...this.timeSlotOverlays],
        start: this.start,
        end: this.start + this.span,
        cursor: this.marker,
      };
    }
    async restoreSelection(state = {}) {
      if (state.timelineLayers) {
        this.restoreLayers(state.timelineLayers);
        this.toolbarLayout();
      }
      const restoreOverlays = Array.isArray(state.timeSlotOverlays);
      if (restoreOverlays) this.timeSlotOverlays = overlaySelection(state.timeSlotOverlays);
      const restoreViews = Array.isArray(state.shownViews);
      if (restoreViews) this.shownViews = new Set(state.shownViews);
      const streams = Array.isArray(state?.streamIds) ? new Set(state.visibleStreams || state.streamIds) : null;
      const signals = Array.isArray(state?.signalIds) ? new Set(state.visibleSignals || state.signalIds) : null;
      if (!streams && !signals && !restoreViews) {
        if (state.timelineLayers || restoreOverlays) {
          this.queueDraw();
          this.refreshViewport(false);
        }
        return;
      }
      const updates = [];
      for (const st of this.streams()) {
        if (streams && (this.selection.get(st.id) !== false) !== streams.has(st.id)) {
          this.selection.set(st.id, streams.has(st.id));
          updates.push({ streamId: st.id, visible: streams.has(st.id) });
        }
        if (signals)
          for (const field of this.fields(st)) {
            if (!field.signalId) continue;
            const visible = signals.has(field.signalId);
            if ((this.fieldSelection.get(field.signalId) !== false) !== visible) {
              this.fieldSelection.set(field.signalId, visible);
              updates.push({ streamId: st.id, fieldName: field.name, visible });
            }
          }
      }
      this.renderRows();
      this.geometry();
      this.inspect();
      if (this.capable('saveSelection')) {
        await Promise.all(updates.map((params) => this.call('saveSelection', params)));
        this.refreshViewport();
      }
    }
    visibleIds() {
      if (this.options?.focused) {
        const inputs = new Set(this.options.focused.inputs.map(id => this.signalMap.get(id)?.streamId));
        return this.streams().filter(stream => inputs.has(stream.id)).map(stream => stream.id);
      }
      return this.streams()
        .filter((s) => this.selection.get(s.id) !== false)
        .map((s) => s.id);
    }
    refreshViewport(force = true) {
      if (!this.sessionId || this.disposed || this.viewportUpdatesPaused) return;
      this.forceViewport ||= force;
      if (this.viewportQueued) return;
      this.viewportQueued = true;
      // The webview can throttle window timers to one tick per second even
      // while wheel events and animation frames continue at display speed.
      queueMicrotask(() => this.flushViewport());
    }
    flushViewport() {
      if (!this.sessionId || this.disposed) {
        this.viewportQueued = this.forceViewport = false;
        return;
      }
      const now = performance.now();
      if (now - (this.lastViewportQuery ?? -Infinity) < 16) {
        this.queryFrame = requestAnimationFrame(() => {
          this.queryFrame = undefined;
          this.flushViewport();
        });
        return;
      }
      const force = this.forceViewport;
      this.viewportQueued = this.forceViewport = false;
      this.lastViewportQuery = now;
      this.requestViewport(force);
    }
    clearViewportSendRetry() {
      clearTimeout(this.viewportSendTimer);
      this.viewportSendTimer = undefined;
      this.viewportSendDelay = 0;
    }
    retryViewportSend() {
      if (this.viewportSendTimer !== undefined || !this.sessionId || this.disposed) return;
      this.viewportSendDelay = Math.min(2000, (this.viewportSendDelay || 125) * 2);
      this.viewportSendTimer = setTimeout(() => {
        this.viewportSendTimer = undefined;
        this.refreshViewport(false);
      }, this.viewportSendDelay);
    }
    requestViewport(force) {
      if (!this.sessionId || this.viewportUpdatesPaused) return;
      let includeTimeSlots = false;
      const bounds = this.scroll.getBoundingClientRect();
      const heights = new Map(), requested = new Map(), sharedGroups = new Set(), visibleScopes = new Set();
      for (const track of this.tracks) {
        const rect = track.el.getBoundingClientRect();
        const visible = rect.bottom > bounds.top && rect.top < bounds.bottom;
        if (!track.info && track.st?.kind === 'image') this.sizeVideoPreview(this.panels.get(track.st.id), visible);
        if (visible) {
          includeTimeSlots ||= this.trackWantsTimeSlots(track);
          for (const scope of track.rangeScopeIds || []) visibleScopes.add(scope);
        }
        const sharedIds = track.st?.sharedYScale && !track.derived && !track.info
          ? this.panels.get(track.st.id)?.sharedScaleIds : undefined;
        if (!visible && !sharedIds?.length) continue;
        const height = Math.max(1, track.canvas.clientHeight);
        for (const id of track.ids) {
          heights.set(id, Math.max(heights.get(id) || 0, height));
          if (!visible) continue;
          if (sharedIds?.length && this.names.get(this.signalMap.get(id)?.graphType) === 'xy')
            sharedGroups.add(sharedIds);
          else requested.set(id, null);
        }
      }
      // The worker computes shared Y limits from the traces in the same request.
      for (const ids of sharedGroups) for (const id of ids) requested.set(id, ids);
      const dt = this.span / Math.min(this.w, 32764),
        t0 = Math.floor(this.start / dt) * dt,
        width = clamp(Math.ceil((this.start + this.span - t0) / dt), 1, 32766);
      const traces = [], stale = new Set(), retried = new Set();
      for (const [id, sharedIds] of requested) {
        const s = this.signalMap.get(id);
        if (!s) continue;
        const t = {
          traceId: traces.length + 1,
          signalId: id,
          graphType: s.graphType || 1,
          height: heights.get(id),
        };
        if (s.view) {
          t.analysis = {inputs: s.inputs, spacing: analysisViews.definitions.get(s.view)?.spacing || 32};
          if (this.options.focused && t.graphType !== 5 && finite(this.marker)) t.analysis.at = this.marker;
        }
        const format = this.names.get(t.graphType);
        if (format === 'xy')
          t.scale = this.scales.get(this.scaleKey(id)) || { mode: 'auto' };
        if (format === 'filmstrip') {
          t.acceptSourceRect = true;
          t.filmGuard = 2;
        }
        traces.push(t);
        const signature = JSON.stringify([
          this.revision,
          this.sourceId,
          t.graphType,
          format === 'xy' ? null : t.height,
          t.scale, t.analysis, includeTimeSlots,
          s.rangeScopeIds,
          sharedIds,
        ]);
        const sameSignature = this.signatures.get(id) === signature;
        const retry = !force && sameSignature && this.activeSignals.get(id) === retryRead;
        if (retry) {
          retried.add(id);
          for (const member of sharedIds || []) retried.add(member);
        }
        if (force || !sameSignature || retry || !this.activeSignals.has(id)) {
          stale.add(id);
          for (const member of sharedIds || []) stale.add(member);
        }
        this.signatures.set(id, signature);
      }
      const changed = traces.filter((t) => stale.has(t.signalId));
      for (const id of this.activeSignals.keys())
        if (!requested.has(id) || stale.has(id)) this.activeSignals.delete(id);
      for (const [scope, active] of this.activeScopes) {
        if (!visibleScopes.has(scope) || force || active.revision !== this.revision ||
            active.includeTimeSlots !== includeTimeSlots)
          this.activeScopes.delete(scope);
        else if (active.requestId === retryRead) {
          retried.add(scope);
          this.activeScopes.delete(scope);
        }
      }
      for (const [key, r] of this.requests)
        if (!r.traces.some((t) => this.activeSignals.get(t.signalId) === key) &&
            !r.rangeScopeIds.some(scope => this.activeScopes.get(scope)?.requestId === key &&
              !r.done.has('ranges:' + scope)))
          this.cancelViewport(r);
      const directScopes = [...visibleScopes].filter(scope => !this.activeScopes.has(scope));
      if (!changed.length && !directScopes.length) return;
      const scopeSet = new Set(directScopes);
      for (const t of changed) {
        for (const scope of this.signalMap.get(t.signalId)?.rangeScopeIds || []) {
          scopeSet.add(scope);
          if (retried.has(t.signalId)) retried.add(scope);
        }
      }
      const req = {
        type: 'viewport',
        version: '1.0',
        sourceId: this.sourceId,
        sessionId: this.sessionId,
        requestId: ++this.nextId,
        viewportRevision: this.revision,
        start: this.start,
        end: this.start + this.span,
        t0,
        dt,
        width,
        traces: changed,
        rangeScopeIds: [...scopeSet],
        includeTimeSlots,
      };
      for (const t of changed) this.activeSignals.set(t.signalId, req.requestId);
      for (const scope of directScopes)
        this.activeScopes.set(scope, { requestId: req.requestId, revision: this.revision, includeTimeSlots });
      const pending = {
        ...req,
        retried,
        targets: new Map(changed.map((t) => [t.traceId, t])),
        done: new Set(),
        scopes: new Map(),
      };
      this.requests.set(req.requestId, pending);
      const wireTraces = changed.map(t => t.analysis ? {...t, signalId: t.analysis.inputs[0]} : t);
      if (this.send({ ...req, traces: wireTraces }) !== false) {
        this.clearViewportSendRetry();
        return;
      }
      if (this.requests.get(req.requestId) !== pending) return;
      this.requests.delete(req.requestId);
      for (const { signalId } of changed) {
        if (this.activeSignals.get(signalId) !== req.requestId) continue;
        if (retried.has(signalId)) this.activeSignals.set(signalId, retryRead);
        else this.activeSignals.delete(signalId);
      }
      for (const scope of directScopes) {
        const active = this.activeScopes.get(scope);
        if (active?.requestId !== req.requestId) continue;
        if (retried.has(scope)) active.requestId = retryRead;
        else this.activeScopes.delete(scope);
      }
      this.retryViewportSend();
    }
    cancelViewport(request) {
      this.requests.delete(request.requestId);
      this.send({ type: 'viewportCancel', version: '1.0', sessionId: this.sessionId,
        requestId: request.requestId, viewportRevision: request.viewportRevision });
    }
    streams() {
      const catalogue = this.catalogue;
      const meta = new Map((catalogue.streams || []).map((s) => [s.id, s]));
      const result = [];
      const seen = new Set();
      const ordered = (nodes) =>
        nodes
          .slice()
          .sort(
            (a, b) => (this.streamOrder.get(a.id) ?? Infinity) - (this.streamOrder.get(b.id) ?? Infinity),
          );
      const walk = (nodes, ancestors) => {
        for (const node of ordered(nodes)) {
          if (node.id === '$tags' || seen.has(node.id)) continue;
          seen.add(node.id);
          const st = meta.get(node.id);
          const children = node.children || [];
          const nested = children.filter((n) => n.kind === 'group');
          const leaves = node.kind === 'group' ? children.filter((n) => n.kind !== 'group') : [node];
          result.push({
            id: node.id,
            label: node.label,
            kind: 'values',
            fields: leaves.map((n) => ({
              name: n.label,
              label: n.label,
              signalId: n.signalId || n.id,
              unit: n.unit,
            })),
            ...st,
            depth: ancestors.length,
            ancestors,
            headingOnly: !st && !leaves.length,
          });
          walk(nested, [...ancestors, node.id]);
        }
      };
      walk(catalogue.tree || [], []);
      for (const st of ordered(catalogue.streams || [])) if (!seen.has(st.id)) result.push(st);
      return result;
    }
    fields(st) {
      const fields = (st.fields || []).filter(f => !this.signalMap.get(f.signalId)?.infoOnly);
      const described = new Set(fields.map((field) => field.signalId));
      for (const signal of this.signalMap.values()) {
        if (!signal.view && !signal.infoOnly && signal.streamId === st.id && !described.has(signal.id)) {
          fields.push({ name: signal.fieldName || signal.label, label: signal.label,
            signalId: signal.id, unit: signal.unit });
        }
      }
      const order = this.order.get(st.id);
      if (order) fields.sort((a, b) => order.indexOf(a.signalId) - order.indexOf(b.signalId));
      return fields;
    }
    streamIds(st) {
      return [...this.signalMap.values()]
        .filter((s) => !s.view && !s.infoOnly && s.streamId === st.id)
        .map((s) => s.id)
        .concat(
          (st.fields || [])
            .map((f) => f.signalId)
            .filter(id => id && !this.signalMap.get(id)?.infoOnly),
        )
        .filter((id, i, a) => a.indexOf(id) === i);
    }
    filteredStreams() {
      return this.streams().filter(
        (s) =>
          this.selection.get(s.id) !== false &&
          !(s.ancestors || []).some(id => this.selection.get(id) === false || this.expansion.get(id) === 'closed'),
      );
    }
    toolbarLayout() {
      this.commandBar.update();
    }
    capable(method) {
      const caps = this.catalogue.capabilities;
      return Array.isArray(caps) ? caps.includes(method) : Boolean(caps?.[method]);
    }
    available(id) {
      if (this.options.availableActions && !this.options.availableActions.includes(id)) return false;
      if (id === 'pauseUpdates') return !this.options.readOnly && !!this.options.visibleActions?.includes(id);
      if (this.options.focused && (id === 'streams' || id === 'addTag')) return false;
      if (id === 'freeze') return this.capable('freeze');
      if (id === 'addTag') return this.capable('addTagFile') && !this.options.readOnly;
      return true;
    }
    closeMenu() {
      if (this.menu) {
        this.menuAnchor?.removeAttribute('aria-expanded');
        this.menu.remove();
        this.menu = null;
        this.menuAnchor = null;
        this.menuPoint = null;
      }
    }
    popup(anchor, items) {
      const same = this.menuAnchor === anchor && !this.contextPoint;
      this.closeMenu();
      if (same) return;
      const m = element('div', 'sv-popup');
      m.setAttribute('role', 'menu');
      this.menu = m;
      this.menuAnchor = anchor;
      this.root.append(m);
      anchor.setAttribute('aria-expanded', 'true');
      this.menuItems(m, items);
      this.menuPoint = this.contextPoint;
      this.positionMenu(m, anchor, this.menuPoint);
      m.firstElementChild?.focus({ preventScroll: true });
    }
    positionMenu(menu, anchor, point) {
      const base = this.root.getBoundingClientRect();
      const rect = anchor.getBoundingClientRect();
      const width = menu.offsetWidth;
      const x = point?.left ?? (anchor === this.config ? rect.right - width : rect.left);
      const y = point?.bottom ?? rect.bottom;
      menu.style.left = clamp(x - base.left, 2, Math.max(2, base.width - width - 2)) + 'px';
      menu.style.top = clamp(y - base.top, 2, Math.max(2, base.height - menu.offsetHeight - 2)) + 'px';
    }
    menuItems(m, items) {
      for (const item of items) {
        if (!item) {
          m.append(element('hr'));
          continue;
        }
        const b = element('button', 'sv-menu-option');
        b.type = 'button';
        b.disabled = !!item.disabled;
        b.setAttribute('role', item.checked == null ? 'menuitem' : 'menuitemcheckbox');
        b.append(element('span', '', item.label));
        b.onclick = () => {
          this.closeMenu();
          item.click();
        };
        if (item.checked != null) {
          b.setAttribute('aria-checked', item.checked);
          const cb = element('input');
          cb.type = 'checkbox';
          cb.checked = item.checked;
          cb.tabIndex = -1;
          cb.setAttribute('aria-hidden', 'true');
          b.append(cb);
        }
        m.append(b);
      }
    }
    menuConfig(anchor) {
      const items = [];
      for (const list of groups) {
        const g = list.filter((a) => this.available(a[0]));
        if (!g.length) continue;
        if (items.length) items.push(null);
        for (const [id, label] of g)
          items.push({
            label,
            checked: this.visibleActions.has(id),
            click: () => {
              if (this.visibleActions.has(id)) this.visibleActions.delete(id);
              else this.visibleActions.add(id);
              this.toolbarLayout();
              this.menuConfig(this.config);
            },
          });
      }
      this.popup(anchor, items);
    }
    action(id, anchor) {
      if (id === 'in' || id === 'out') {
        const ratio =
          this.options.zoomAnchor !== 'center' &&
          finite(this.marker) &&
          this.marker >= this.start &&
          this.marker <= this.start + this.span
            ? (this.marker - this.start) / this.span
            : 0.5;
        this.zoom(id === 'in' ? 2 : 0.5, ratio);
      } else if (id === 'pauseUpdates') {
        if (!this.available(id)) return;
        this.viewportUpdatesPaused = !this.viewportUpdatesPaused;
        if (this.viewportUpdatesPaused) {
          this.clearViewportSendRetry();
          this.activeSignals.clear();
          this.activeScopes.clear();
          for (const request of this.requests.values()) this.cancelViewport(request);
        } else this.refreshViewport(true);
        this.toolbarLayout();
      } else if (id === 'fit') {
        const displayed = this.options.fitScope === 'displayed';
        this.call('fit', displayed ? { streamIds: this.visibleIds() } : {})
          .then((r) => {
            if (r) {
              let {start, end} = r;
              if (this.annotations) {
                for (const items of [this.annotations.global || [], ...this.annotations.lanes.values()]) {
                  for (const item of items) {
                    start = Math.min(start, item.time);
                    end = Math.max(end, item.end ?? item.time);
                  }
                }
              }
              this.navigate(start, end > start ? end - start : 1);
            }
          })
          .catch((e) => this.setStatus(e.message));
      } else if (id === 'center' && finite(this.marker))
        this.navigate(this.marker - this.span / 2, this.span);
      else if (id === 'end')
        this.navigate((this.catalogue.range?.end || this.start + this.span) - this.span, this.span);
      else if (id === 'first' || id === 'last') {
        // Strict navigation beyond the data bounds also handles zero and tied starts.
        const first = id === 'first';
        return this.lookup('navigate', first ? 'next' : 'previous',
          first ? -Number.MAX_VALUE : Number.MAX_VALUE);
      }
      else if (id === 'prev' || id === 'next') this.lookup('navigate', id === 'prev' ? 'previous' : 'next');
      else if (id === 'prevEdge' || id === 'nextEdge')
        this.lookup('transition', id === 'prevEdge' ? 'previous' : 'next');
      else if (id === 'streams')
        this.popup(
          anchor,
          this.streams().map((s) => ({
            label: s.label,
            checked: this.selection.get(s.id) !== false,
            click: () => {
              this.toggleStream(s);
              this.action('streams', this.buttons.get('streams'));
            },
          })),
        );
      else if (id === 'addTag') {
        if (this.options.hostEvents || this.options.onAction)
          this.post('addTagFile', { streams: this.streams().map(({ id, label }) => ({ id, label: label || id })) });
        else
          this.popup(
            anchor,
            [{ id: null, label: 'Recording-wide tags' }, ...this.streams()].map((s) => ({
              label: s.label,
              click: () =>
                this.call('addTagFile', s.id ? { streamId: s.id } : {}).catch((e) =>
                  this.setStatus(e.message),
                ),
            })),
          );
      } else if (id === 'export')
        this.popup(
          anchor,
          ['html', 'csv', 'tsv'].map((format) => ({
            label: format === 'html' ? 'Interactive HTML report' : format.toUpperCase() + ' table',
            click: () => this.post('export', { format, ...this.exportSelection() }),
          })),
        );
      else if (id in this.flags) {
        if (cursorToggles.has(id)) return this.setLayer(id, !this.layerEnabled(id));
        this.flags[id] = !this.flags[id];
        if (id === 'snap') this.updatePointerSnap(this.pointerShiftKey);
        if (id === 'freeze')
          this.call(this.flags.freeze || !this.capable('resume') ? 'freeze' : 'resume', {
            enabled: this.flags.freeze,
          }).catch((e) => {
            this.flags.freeze = !this.flags.freeze;
            this.toolbarLayout();
            this.setStatus(e.message);
          });
        this.toolbarLayout();
        this.queueDraw();
      }
    }
    post(type, data) {
      if (this.options.hostEvents) this.sendUiEvent(type, data);
      else this.options.onAction?.({ type, ...data });
    }
    toggleStream(st) {
      const visible = this.selection.get(st.id) === false;
      this.selection.set(st.id, visible);
      this.renderRows();
      this.geometry();
      this.inspect();
      this.persist({ streamId: st.id, visible });
    }
    toggleField(st, f) {
      const visible = this.fieldSelection.get(f.signalId) === false;
      this.fieldSelection.set(f.signalId, visible);
      this.renderRows();
      this.geometry();
      this.persist({ streamId: st.id, fieldName: f.name, visible });
    }
    persist(params) {
      this.rememberView(true);
      if (this.options.presentation?.streams?.[params.streamId]?.member)
        this.options.onBlockAction?.({type:'visibility', streamId:params.streamId, field:params.fieldName, visible:params.visible});
      if (this.capable('saveSelection'))
        this.call('saveSelection', params)
          .then(() => this.refreshViewport())
          .catch((e) => this.setStatus(e.message));
    }
    setPresentation(presentation) {
      this.options.presentation = presentation;
      for (const stream of this.catalogue.streams || []) {
        const entry = presentation.streams[stream.id];
        if (!entry?.member) continue;
        this.selection.set(stream.id, entry.visible);
        for (const s of this.catalogue.signals) {
          if (s.streamId === stream.id && !s.infoOnly) this.fieldSelection.set(s.id, !entry.hidden.includes(s.fieldName));
        }
      }
      this.renderRows();
      this.geometry();
      this.inspect();
      this.refreshViewport();
    }
    annotationRow(items, panel) {
      const row = element('div', 'sv-grid sv-annotations');
      const label = panel ? 'Stream tags' : 'Global tags';
      row.append(element('span', 'sv-cell', label));
      if (panel) panel.rows.add({ id:'tags', el:row });
      else this.body.append(row);
      const lane = new TimelineLane(this, row, [], panel?.st, { info:true, rangeTypes:new Set(), label });
      lane.annotations = items;
    }
    retireRows() {
      for (const object of this.rowObjects) object.dispose();
      this.rowObjects.length = 0;
      this.tracks.length = 0;
      this.panels.clear();
      this.clearTimelineHover();
      this.navigationTracks = new WeakMap();
    }
    renderRows() {
      const focus = document.activeElement;
      const focusedCheckbox = this.body.contains(focus)
        ? focus.closest('.sv-xy-sidebar input[type=checkbox]') : null;
      const checkboxStream = focusedCheckbox?.closest('[data-stream]')?.dataset.stream;
      const checkboxSignal = focusedCheckbox?.closest('[data-signal]')?.dataset.signal;
      this.retireRows();
      this.body.replaceChildren();
      if (this.options.focused) {
        const signal = this.signalMap.get(this.options.focused.id);
        if (!signal) {
          this.body.append(element('div','sv-empty',this.catalogue.loading ? 'Loading signal…' : 'Signal unavailable'));
          return;
        }
        const st = this.streams().find(s=>s.id===signal.streamId) || {id:signal.streamId, label:signal.label};
        const panel = element('section','sv-panel sv-focused'), row = element('div','sv-grid sv-content');
        const side = element('div','sv-left',signal.label);
        side.dataset.signal = signal.id;
        panel.append(row); row.append(side); this.body.append(panel);
        const p = new SidebarGroup(this, st, panel, side);
        new SidebarItem(this, signal.id, side, p);
        p.track = new TimelineLane(this, row, [signal.id], st, { signalId: signal.id, derived: !!signal.view });
        if (st.sharedYScale && !signal.view && this.names.get(signal.graphType) === 'xy')
          p.sharedScaleIds = [signal.id];
        this.setSelection(st.id, signal.id, signal.id);
        this.queueDraw();
        return;
      }
      const tags = [...this.signalMap.values()].filter((s) => !s.infoOnly && this.names.get(s.graphType) === 'tags');
      if (tags.length) {
        const lane = element('div', 'sv-track sv-grid sv-tags');
        const heading = element('span', 'sv-cell sv-tag-heading', 'Data tags');
        if (tags.length === 1) heading.dataset.signal = tags[0].id;
        lane.append(heading);
        this.body.append(lane);
        new SidebarItem(this, '$tags', heading);
        new TimelineLane(this, lane, tags.map(t => t.id), null);
      }
      const rows = new RowList(this.body);
      const groups = this.filteredStreams();
      if (this.options.blockLayout) {
        this.annotations = annotations(groups, this.options.presentation);
        if (this.annotations.global) this.annotationRow(this.annotations.global);
        this.toolbarLayout();
      }
      const infoScopes = new Map();
      const hostInfoLanes = [...(this.options.infoLanes || [])];
      for (const scope of this.catalogue.rangeScopes || []) {
        if (!scope.infoLane) continue;
        if (!infoScopes.has(scope.streamId)) infoScopes.set(scope.streamId, []);
        infoScopes.get(scope.streamId).push(scope);
      }
      for (const stream of groups) {
        const st = stream,
          panel = element('section', 'sv-panel');
        const media = st.kind === 'audio' || st.kind === 'image';
        const ids = this.streamIds(st).filter((id) => this.signalMap.has(id));
        const xyIds = ids.filter((id) => this.names.get(this.signalMap.get(id).graphType) === 'xy');
        const xyGroup = !media && ids.length > 0 && xyIds.length === ids.length;
        rows.add({ id: st.id, el: panel });
        const name = element('div', 'sv-cell sv-panel-name');
        const collapsed = this.expansion.get(st.id) === 'closed';
        const p = new SidebarGroup(this, st, panel, name);
        p.xyGroup = xyGroup;
        const scopes = infoScopes.get(st.id) || [];
        p.buildHeading(collapsed, groups);
        this.stats(p);
        if (collapsed) continue;

        for (const { id, infoLane } of scopes) {
          // A host can supply content for the same row without redefining its scope or placement.
          const index = hostInfoLanes.findIndex(lane => lane.groupId === st.id && lane.id === infoLane.id &&
            (lane.text != null || lane.signalIds?.length) &&
            lane.before == null && lane.after == null && lane.rangeScopeIds == null && lane.rangeTypes == null);
          const content = index < 0 ? undefined : hostInfoLanes.splice(index, 1)[0];
          const signalIds = new Set([...(infoLane.signalIds || []), ...(content?.signalIds || [])]);
          p.rows.add(new InfoLane(this, {
            ...infoLane, rangeScopeIds: [id], text: content?.text ?? infoLane.text,
            signalIds: [...signalIds].filter(signalId => this.signalMap.has(signalId)),
          }, p));
        }
        if (this.options.blockLayout) {
          const tags = this.annotations.lanes.get(st.id);
          if (tags) this.annotationRow(tags, p);
          const annotations = [...this.signalMap.values()].filter(s =>
            s.streamId === st.id && s.infoOnly && this.names.get(s.graphType) === 'slices');
          if (annotations.length) {
            const row = element('div', 'sv-grid sv-annotations');
            row.append(element('span', 'sv-cell', annotations.map(s => s.label).join(', ')));
            p.rows.add({ id: 'annotations', el: row });
            new TimelineLane(this, row, annotations.map(s => s.id), st, { info: true, rangeTypes: new Set() });
          }
        }
        if (st.error && !this.options.blockLayout) {
          const error = element('div', 'sv-diagnostic', st.error);
          p.rows.add({ id: 'diagnostic', el: error });
        }
        if (st.headingOnly || (st.error && this.options.blockLayout)) continue;
        const dedicated = new Set(media ? [] : xyIds.filter(id => this.waveformRowIds.has(id)));
        const enabled = new Set(ids.filter(id => dedicated.has(id) || this.fieldSelection.get(id) !== false));
        if (st.sharedYScale) p.sharedScaleIds = xyIds.filter((id) => enabled.has(id));
        if (xyGroup) {
          this.xyRows(p, enabled, dedicated);
        } else if (!media && ids.length) {
          for (const field of this.fields(st)) {
            if (!this.signalMap.has(field.signalId)) continue;
            this.signalRow(p, field, enabled.has(field.signalId), dedicated.has(field.signalId));
            this.viewRows(p, field.signalId);
          }
        } else if (media || this.fields(st).length) {
          const content = element('div', 'sv-grid sv-content');
          p.side = element('div', 'sv-left');
          content.append(p.side);
          p.rows.add({ id: 'content', el: content });
          if (media) new MediaSidebar(p);
          else new ValueSidebar(p, this.fields(st), p.side);
          p.track = new TimelineLane(this, content, [...enabled], st);
          const height = st.kind === 'image' ? 180 : st.kind === 'audio' ? 105 : 90;
          p.track.makeResizable(content, height, st.kind !== 'image');
          for (const id of ids) this.viewRows(p, id);
        }
        this.viewRows(p, st.id);
        this.updateDetail(p);
      }
      this.addInfoLanes(rows, hostInfoLanes);
      if (this.options.blockLayout) {
        const hidden = this.streams().filter(s => this.selection.get(s.id) === false);
        for (const s of hidden) {
          const show = element('button', 'sv-menu-option', 'Show ' + s.label);
          show.onclick = () => this.toggleStream(s);
          if (!this.options.onBlockAction || !this.options.presentation?.streams?.[s.id]?.member) this.body.append(show);
        }
      }
      if (!rows.elements.size && !tags.length)
        this.body.append(
          element('div', 'sv-empty', this.opened ? 'No displayed streams' : 'Opening recording…'),
        );
      const active = this.panels.get(this.activeStream);
      const slotLane = this.activeTimeSlotScope != null &&
        active?.tracks.find(t => t.timeSlotScopeId === this.activeTimeSlotScope);
      if (slotLane) {
        this.setSelection(active.st.id, undefined, undefined, slotLane.timeSlotScopeId);
      } else if (active?.xyGroup) {
        const id = this.activeLaneSignal ?? this.activeSignal;
        const lane = active.tracks.find((track) => track.singleSignal === id);
        this.setSelection(this.activeStream, lane?.singleSignal, lane?.singleSignal);
      } else if (!active?.tracks.some((t) => t.singleSignal === this.activeLaneSignal && t.ids.includes(this.activeSignal))) {
        this.setSelection(this.activeStream, active?.track?.ids[0], active?.track?.singleSignal);
      }
      this.decorateSelection();
      if (focusedCheckbox)
        this.panels.get(checkboxStream)?.signalEntries?.get(checkboxSignal)?.box?.focus({ preventScroll: true });
      this.queueDraw();
    }
    addInfoLanes(rootRows, definitions) {
      if (!definitions.length) return;
      const assignedScopes = new Set((this.catalogue.rangeScopes || []).map(scope => scope.id));
      for (const { groupId, before, after, signalIds, rangeScopeIds, ...definition } of definitions) {
        const panel = this.panels.get(groupId);
        const rows = groupId == null ? rootRows : panel?.rows;
        if (!rows || this.expansion.get(groupId) === 'closed') continue;
        const anchor = before ?? after;
        if (anchor != null && !rows.elements.has(anchor)) continue;
        const lane = new InfoLane(this, {
          ...definition,
          signalIds: signalIds?.filter(id => this.signalMap.has(id)),
          rangeScopeIds: rangeScopeIds?.filter(id => assignedScopes.has(id)),
        }, panel);
        if (anchor == null) rows.add(lane);
        else rows.insert(lane, { before, after });
      }
    }
    xyRows(p, enabled, dedicated) {
      p.signalEntries = new Map();
      const fields = this.fields(p.st);
      const selectable = [];
      let dedicatedSide;
      for (const field of fields) {
        if (dedicated.has(field.signalId)) dedicatedSide = this.signalRow(p, field, true, true);
        else selectable.push(field);
      }
      if (dedicatedSide && !selectable.some(field => field.signalId)) {
        // Keep stream inspection fields and records available even without a signal list.
        new ValueSidebar(p, selectable, dedicatedSide);
      } else {
        this.xyList(p, selectable, enabled);
      }
      for (const field of fields) if (field.signalId) this.viewRows(p, field.signalId);
    }
    xyList(p, fields, enabled) {
      const group = element('div', 'sv-grid sv-xy-group');
      const stack = element('div', 'sv-xy-stack');
      p.side = element('div', 'sv-left sv-xy-sidebar');
      if (!this.options?.blockLayout) p.side.append(element('span', 'sv-meta', 'Selected signals'));
      group.append(p.side, stack);
      p.rows.add({ id: 'xy', el: group });
      new ValueSidebar(p, fields, p.side);
      for (const field of fields) {
        const id = field.signalId;
        if (!enabled.has(id)) continue;
        const name = field.label || field.name;
        const row = element('div', 'sv-xy-lane');
        row.dataset.track = id;
        stack.append(row);
        const track = new TimelineLane(this, row, [id], p.st, { signalId: id, label: name });
        track.label = element('span', 'sv-lane-label', name);
        track.label.setAttribute('aria-hidden', 'true');
        track.label.style.color = this.colours.get(id) || colours[0];
        track.slot.append(track.label);
        track.makeResizable(row, 75);
      }
    }
    signalRow(p, field, enabled, dedicated) {
      const id = field.signalId;
      const kind = this.names.get(this.signalMap.get(id).graphType);
      const row = element('div', 'sv-grid sv-content sv-signal-track');
      const side = element('div', 'sv-left');
      row.dataset.track = id;
      row.append(side);
      p.rows.add({ id: 'signal:' + id, el: row });
      new ValueSidebar(p, [field], side, { records: false, dedicated });
      const track = new TimelineLane(this, row, enabled ? [id] : [], p.st, {
        signalId: id, label: p.st.label + ' · ' + (field.label || field.name) + ' timeline',
      });
      if (!p.track) p.track = track;
      track.makeResizable(row, kind === 'xy' ? 75 : 38);
      return side;
    }
    viewRows(p, parent) {
      for (const view of this.views?.values() || []) {
        const rowId = 'view:' + view.id;
        if (view.parent !== parent || !this.shownViews.has(view.id) || p.rows.elements.has(rowId)) continue;
        const row = element('div','sv-grid sv-content sv-analysis-row');
        row.dataset.track = view.id;
        const side = element('div','sv-left');
        const item = new SidebarItem(this, view.id, side, p);
        if (view.placement === 'group') {
          row.setAttribute('role', 'group');
          const collapsed = this.expansion.get(view.id) === 'closed';
          const toggle = iconButton(collapsed ? 'chevron-right' : 'chevron-down', 'Expand or collapse '+view.label, () => {
            this.expansion.set(view.id, collapsed ? 'open' : 'closed'); this.renderRows(); this.geometry();
          }, item);
          toggle.setAttribute('aria-expanded', !collapsed);
          side.append(toggle);
          if (collapsed) {
            side.append(element('strong', '', view.label));
            row.append(side);
            p.rows.add({ id: rowId, el: row });
            continue;
          }
        }
        side.append(element('span','',view.label));
        if (view.view === 'spectrogram') {
          const signal = this.signalMap.get(view.inputs[0]);
          const source = signal.analysis.kind === 'luma' ? 'Frame brightness' : signal.label;
          const subtitle = source?.trim() ? source + ' · dB rel. peak' : 'dB rel. peak';
          side.append(element('span', 'sv-meta', subtitle));
        }
        side.dataset.signal = view.id;
        row.append(side);
        p.rows.add({ id: rowId, el: row });
        const track = new TimelineLane(this, row, [view.id], p.st, {
          signalId: view.id, label: p.st.label + ' · ' + view.label, derived: true,
        });
        track.makeResizable(row, 105);
      }
    }
    stats(p) {
      if (!p.stats) return;
      const d = this.details.get(p.st.id),
        str = [];
      if (this.options?.blockLayout) {
        const hidden = this.options.presentation?.streams?.[p.st.id]?.hidden || [];
        const unknown = hidden.filter(name => !(p.st.fields || []).some(f => f.name === name));
        const count = d?.header?.count;
        const warnings = [];
        if (unknown.length) warnings.push(p.st.label + ': check hidden field names ' + unknown.join(', '));
        if (Number.isInteger(count) && count !== (d.recordCount ?? d.records.length))
          warnings.push(p.st.label + ' at tick ' + d.timeslot + ': correct the header count to match the payload.');
        p.stats.title = warnings.join('\n');
        if (p.stats.title && p.lastWarning !== p.stats.title)
          this.options.onBlockAction?.({type:'warning', text:p.stats.title});
        p.lastWarning = p.stats.title;
        p.stats.textContent = 'slot: ' + (d?.timeslot ?? '-') + ' block: ' + (d?.blockNumber ?? '-') +
          ' of ' + (d?.blockCount ?? p.st.blockCount ?? '-') + ' block-size: ' + (d?.size ?? '-') + ' bytes';
        const errors = (p.st.diagnostics || []).filter(d => d.severity === 'error');
        if (errors.length || p.st.error) {
          const icon = element('span', 'codicon codicon-error');
          icon.title = errors.map(e => [e.file, e.message, e.timeslot == null ? '' : 'tick ' + e.timeslot,
            e.byteOffset == null ? '' : 'byte ' + e.byteOffset, e.guidance].filter(Boolean).join(' · ')).join('\n') || p.st.error;
          icon.setAttribute('aria-label', icon.title);
          p.stats.prepend(icon);
        }
        return;
      }
      if (p.st.description) str.push(p.st.description);
      if (p.st.blockCount != null)
        str.push('blocks: ' + p.st.blockCount, 'size: ' + (d?.size ?? '—') + ' bytes');
      p.stats.textContent = str.join('   ');
    }
    groupMenu(anchor, p) {
      const items = this.sidebarActions(p.st);
      if (this.options.blockLayout && this.options.presentation?.streams?.[p.st.id]?.member)
        items.unshift({label:'Hide stream', click:() => this.toggleStream(p.st)});
      const ids = this.streamIds(p.st);
      items.push({
        label: 'Export stream…',
        click: () =>
          this.post('export', {
            ...this.exportSelection(),
            streamIds: [p.st.id],
            signalIds: ids,
            format: 'csv',
          }),
      });
      this.popup(anchor, items);
    }
    sizeVideoPreview(panel, visible) {
      const button = panel?.thumb?.parentElement;
      if (!button) return;
      if (!visible || !button.clientWidth || !button.clientHeight) {
        panel.previewSize = null;
        return;
      }
      const width = button.clientWidth,
        height = button.clientHeight;
      if (panel.previewSize?.width === width && panel.previewSize.height === height) return;
      panel.previewSize = { width, height };
      if (!this.inspectQueued && finite(this.marker)) {
        this.queueInspection(panel.st.id, this.marker, this.inspectGen);
      }
    }
    layerDefault(key) {
      return key !== 'guides' && key !== 'range:23';
    }
    restoreLayers(saved) {
      const entries = saved && typeof saved === 'object' && !Array.isArray(saved) ? Object.entries(saved) : [];
      this.layerOverrides = new Map(entries.filter(([key, value]) =>
        typeof value === 'boolean' && key !== 'range:23' && value !== this.layerDefault(key) &&
        !key.startsWith('graph:') && !key.startsWith('view:')));
      for (const key of cursorToggles) this.flags[key] = this.layerOverrides.get(key) ?? this.layerDefault(key);
    }
    layerEnabled(key) {
      if (cursorToggles.has(key)) return this.flags[key] ?? this.layerDefault(key);
      return this.layerOverrides?.get(key) ?? this.layerDefault(key);
    }
    setLayer(key, enabled) {
      if (enabled === this.layerDefault(key)) this.layerOverrides.delete(key);
      else this.layerOverrides.set(key, enabled);
      if (cursorToggles.has(key)) {
        this.flags[key] = enabled;
        this.buttons.get(key)?.setAttribute('aria-pressed', String(enabled));
        if (key === 'labels' && enabled) this.inspect();
      }
      this.queueDraw();
      this.rememberView();
    }
    showPresentation(view, show) {
      if (!this.views.has(view.id)) return;
      if (show) {
        this.shownViews.add(view.id);
        this.expansion.delete(view.id);
      } else this.shownViews.delete(view.id);
      this.renderRows();
      this.geometry();
      this.rememberView();
    }
    trackWantsTimeSlots(track) {
      if (track.info) {
        return track.rangeTypes?.has(23) ?? (
          !!track.rangeScopeIds?.length ||
          track.ids.some(id => this.signalMap.get(id)?.rangeScopeIds?.length)
        );
      }
      return this.timeSlotOverlays?.has(track.timeSlotOverlayId) ?? false;
    }
    timeSlotOverlayTracks(st, id) {
      const tracks = this.panels?.get(st?.id)?.tracks;
      if (!tracks) return [];
      const scopes = new Set((this.catalogue.rangeScopes || [])
        .filter(scope => scope.blockTimeSlots).map(scope => scope.id));
      return tracks.filter(track => track.timeSlotOverlayId &&
        (id == null || id === track.singleSignal || (!track.singleSignal && track.ids.includes(id))) &&
        (track.ids.some(signalId => this.renderers.has(signalId) &&
          this.signalMap.get(signalId)?.rangeScopeIds?.some(scope => scopes.has(scope))) ||
          this.trackRanges(track).some(batch => batch.rangeKinds.has(23))));
    }
    toggleTimeSlotOverlay(track) {
      const id = track.timeSlotOverlayId;
      if (this.timeSlotOverlays.has(id)) this.timeSlotOverlays.delete(id);
      else this.timeSlotOverlays.add(id);
      this.refreshViewport(false);
      this.queueDraw();
      this.rememberView();
    }
    sidebarActions(st, id) {
      const sig = this.signalMap.get(id);
      const streamIds = st ? this.streamIds(st) : [];
      const single = sig || (streamIds.length === 1 && this.signalMap.get(streamIds[0]));
      const actions = [{label:'Reset to defaults',click:()=>this.resetDisplay(st,id)}];
      if (single && !this.options.focused) actions.push({label:'Open in Separate Window',
        click:()=>this.post('openSignal',{ id:single.id, inputs:single.inputs || [single.id], title:single.label,
          viewState:{unit:this.unit,start:this.start,span:this.span,cursor:this.marker,
            timelineLayers:Object.fromEntries(this.layerOverrides), timeSlotOverlays:[...this.timeSlotOverlays]} })});
      const overlayTracks = this.timeSlotOverlayTracks(st, id);
      for (const track of overlayTracks) {
        const label = this.signalMap.get(track.singleSignal)?.label || st.label;
        actions.push({
          label: overlayTracks.length > 1 ? 'Time-slot boxes · ' + label : 'Time-slot boxes',
          checked: this.trackWantsTimeSlots(track),
          click: () => this.toggleTimeSlotOverlay(track),
        });
      }
      const unnamedAudioChannels = !id && st?.kind === 'audio' && streamIds.length > 1
        ? streamIds.filter(signalId => !this.signalMap.get(signalId)?.label?.trim()) : [];
      const candidates = [...this.views.values()].filter(v => {
        if (id) return v.parent === id || v.id === id ||
          (v.placement === 'group' && v.streamId === st?.id && v.inputs.includes(id));
        return st && (v.parent === st.id || (streamIds.length === 1 && v.parent === streamIds[0]) ||
          (v.view === 'spectrogram' && unnamedAudioChannels.includes(v.parent)));
      });
      if (candidates.length && !this.options.focused) actions.push(null, ...candidates.map(view => {
        const checked = this.shownViews.has(view.id);
        const label = unnamedAudioChannels.includes(view.parent)
          ? view.label + ' · Channel ' + (streamIds.indexOf(view.parent) + 1) : view.label;
        return { label: 'Show ' + label, checked, click: () => this.showPresentation(view, !checked) };
      }));
      return actions;
    }
    resetDisplay(st,id) {
      const ids = id ? [id] : st ? [st.id,...this.streamIds(st)] : [...this.signalMap.keys(),...this.panels.keys()];
      if (st && !id) this.timeSlotOverlays.delete(timeSlotOverlayId(st));
      for (const key of ids) {
        if (st) this.timeSlotOverlays.delete(timeSlotOverlayId(st, key, this.views.has(key)));
        for (const map of [this.heights,this.expansion,this.order,this.streamOrder,this.drawModes,this.signalModes])
          map.delete(key);
        this.scales.delete(this.scaleKey(key)); this.scaleHistory.delete(this.scaleKey(key));
      }
      for (const v of this.views.values()) if ((!st && !id) || ids.includes(v.parent) || v.id===id) {
        this.timeSlotOverlays.delete(timeSlotOverlayId({ id: v.streamId }, v.id, true));
        this.shownViews.delete(v.id);
        this.heights.delete(v.id);
        this.expansion.delete(v.id);
      }
      if (!st && !id) {
        this.timeSlotOverlays.clear();
        this.visibleActions = new Set(this.options.visibleActions || defaultActions);
        this.restoreLayers();
        this.flags.snap = false;
        this.toolbarLayout();
        this.resizeSide(Math.max(120,Math.round(this.root.clientWidth/8)));
        this.action('fit');
      }
      this.renderRows(); this.geometry(); this.rememberView();
    }
    signalMenu(anchor, id) {
      const s = this.signalMap.get(id);
      const format = this.names.get(s.graphType);
      const common = this.sidebarActions(this.panels.get(s.streamId)?.st, id);
      if (s.view || !['xy','slices'].includes(format)) return this.popup(anchor, common);
      const defaultMode = format === 'slices' ? 'States' : 'Steps';
      const scaleKey = this.scaleKey(id);
      this.popup(anchor, [...common,null,
        {
          label: 'Auto-scale visible range',
          checked: !this.scales.has(scaleKey),
          click: () => {
            this.applyScale(id, null);
          },
        },
        { label: 'Set scale limits…', click: () => this.scaleEditor(id) },
        ...(this.capable('statistics')
          ? [
              {
                label: 'Fit scale to recording',
                click: async () => {
                  try {
                    const ids = this.panels.get(s.streamId)?.sharedScaleIds ?? [id];
                    const values = await Promise.all(ids.map((signalId) => this.call('statistics', { signalId })));
                    const current = this.panels.get(s.streamId)?.sharedScaleIds ?? [id];
                    if (current.length !== ids.length || current.some((signalId, i) => signalId !== ids[i])) return;
                    const valid = values.filter((r) => r && finite(r.min) && finite(r.max));
                    if (!valid.length) return;
                    const min = Math.min(...valid.map((r) => r.min));
                    const max = Math.max(...valid.map((r) => r.max));
                    const margin = min === max ? Math.max(1e-9, Math.abs(min) * 0.01) : 0;
                    this.applyScale(id, {
                      mode: 'fixed',
                      min: min - margin,
                      max: max + margin,
                    });
                  } catch (err) {
                    this.setStatus(err.message);
                  }
                },
              },
            ]
          : []),
        ...(this.scaleHistory.get(scaleKey)?.length
          ? [
              {
                label: 'Previous scale',
                click: () => this.applyScale(id, this.scaleHistory.get(scaleKey).pop(), false),
              },
            ]
          : []),
        ...(['xy', 'slices'].includes(format)
          ? [defaultMode, 'Discrete'].map((mode) => ({
              label: mode,
              checked: (this.drawModes.get(id) || defaultMode) === mode,
              click: () => {
                this.drawModes.set(id, mode);
                this.queueDraw();
              },
            }))
          : []),
        {
          label: 'Hexadecimal readout',
          checked: this.signalModes.get(id) === 'hex',
          click: () => {
            this.signalModes.set(id, this.signalModes.get(id) === 'hex' ? 'decimal' : 'hex');
            this.updateDetail(this.panels.get(s.streamId));
            this.queueDraw();
          },
        },
        ...(s.filters || [])
          .filter(() => this.capable('setFilter'))
          .map((filter) => ({
            label: 'Filter ' + (filter.label || filter),
            click: () =>
              this.call('setFilter', { signalId: id, value: filter.id ?? filter })
                .then(() => this.refreshViewport())
                .catch((e) => this.setStatus(e.message)),
          })),
        ...(this.capable('calibrate') && s.canCalibrate !== false
          ? [true, false].map((enabled) => ({
              label: enabled ? 'Set zero at marker' : 'Remove zero adjustment',
              click: () =>
                this.call('calibrate', { signalId: id, time: this.marker ?? this.start, enabled })
                  .then(() => this.refreshViewport())
                  .catch((e) => this.setStatus(e.message)),
            }))
          : []),
        {
          label: 'Export signal…',
          click: () =>
            this.post('export', {
              ...this.exportSelection(),
              streamIds: [s.streamId],
              signalIds: [id],
              format: 'csv',
            }),
        },
      ]);
    }
    scaleKey(id) {
      const streamId = this.signalMap.get(id)?.streamId;
      return this.panels.get(streamId)?.st.sharedYScale ? 'group:' + streamId : 'signal:' + id;
    }
    applyScale(id, scale, remember = true) {
      const key = this.scaleKey(id);
      if (remember) {
        const stack = this.scaleHistory.get(key) || [];
        stack.push(this.scales.get(key) || null);
        if (stack.length > 30) stack.shift();
        this.scaleHistory.set(key, stack);
      }
      if (scale) this.scales.set(key, scale);
      else this.scales.delete(key);
      this.geometry();
    }
    scaleEditor(id) {
      const b = this.blocks.get(id);
      const scale = this.scales.get(this.scaleKey(id));
      const f = element('form', 'sv-scale-form');
      const title = element('strong', '', 'Fixed Y scale');
      f.append(title);
      const values = [];
      for (const [label, value] of [
        ['Minimum', scale?.min ?? b?.min ?? 0],
        ['Maximum', scale?.max ?? b?.max ?? 1],
      ]) {
        const l = element('label', '', label),
          input = element('input');
        input.type = 'text';
        input.inputMode = 'decimal';
        input.required = true;
        input.value = value;
        l.append(input);
        values.push(input);
        f.append(l);
      }
      const ok = element('button', '', 'Apply');
      ok.type = 'submit';
      const cancel = element('button', '', 'Cancel');
      cancel.type = 'button';
      cancel.onclick = () => f.remove();
      f.append(ok, cancel);
      f.onsubmit = (e) => {
        e.preventDefault();
        const [min, max] = values.map((v) => parseScale(v.value, this.signalMap.get(id)?.unit));
        if (!finite(min) || !finite(max) || min >= max) {
          values[1].setCustomValidity('Maximum must exceed minimum');
          values[1].reportValidity();
          values[1].setCustomValidity('');
          return;
        }
        this.applyScale(id, { mode: 'fixed', min, max });
        f.remove();
      };
      f.onkeydown = (e) => {
        if (e.key === 'Escape') f.remove();
      };
      this.root.append(f);
      values[0].focus();
    }
    decorateSelection() {
      for (const p of this.panels.values()) {
        p.panel.classList.toggle('sv-selected', p.st.id === this.activeStream);
        for (const track of p.tracks)
          if (track.timeSlotScopeId != null)
            track.side.classList.toggle('sv-active-signal',
              p.st.id === this.activeStream && track.timeSlotScopeId === this.activeTimeSlotScope);
        for (const row of p.panel.querySelectorAll('[data-track],[data-signal]')) {
          const lane = row.closest('[data-track]')?.dataset.track;
          const xyEntry = p.xyGroup && !lane;
          const selected = p.st.id === this.activeStream && (xyEntry || lane === this.activeLaneSignal) &&
            (row.dataset.track || row.dataset.signal) === this.activeSignal;
          row.classList.toggle('sv-active-signal', selected);
        }
      }
    }
    selectTrack(track) {
      const signalId = track.timeSlotScopeId == null
        ? (track.ids.includes(this.activeSignal) ? this.activeSignal : track.ids[0]) : undefined;
      this.selectPresentation(track.st.id, signalId, track.singleSignal, track.timeSlotScopeId);
    }
    setSelection(streamId, signalId, laneId, timeSlotScopeId) {
      const groupChanged = streamId !== this.activeStream;
      if (groupChanged || signalId !== this.activeSignal || timeSlotScopeId !== this.activeTimeSlotScope) {
        if (groupChanged || this.markerLookup?.scopeId != null ||
            (this.markerLookup?.signalId && this.markerLookup.mode !== 'snap') || timeSlotScopeId != null)
          this.markerLookup = null;
      }
      this.activeStream = streamId;
      this.activeSignal = signalId;
      this.activeLaneSignal = laneId;
      this.activeTimeSlotScope = timeSlotScopeId;
    }
    selectPresentation(streamId, signalId, laneId, timeSlotScopeId) {
      this.restoreFocus = undefined;
      this.setSelection(streamId, signalId, laneId, timeSlotScopeId);
      this.decorateSelection();
      this.queueDraw();
      this.rememberView();
    }
    updateDetail(p) {
      if (!p) return;
      const d = this.details.get(p.st.id);
      this.stats(p);
      if (p.thumb) {
        const src = d?.image?.src;
        const available = safeImage(src);
        if (available && p.thumb.getAttribute('src') !== src) p.thumb.src = src;
        p.thumb.hidden = !available;
        p.thumb.parentElement.disabled = !available;
        if (this.frameWindows?.has(p.st.id))
          this.options.onBlockAction({type:'frame', streamId:p.st.id, src:available ? src : null});
      }
      for (const item of p.valCells || []) item.update(d);
      if (p.records && p.lastDetail !== d) {
        p.lastDetail = d;
        p.records.replaceChildren();
        p.records.onscroll = null;
        p.records.scrollTop = 0;
        if (d?.records?.length > 1) this.recordTable(p.records, d.records, p, d);
      }
    }
    recordTable(container, records, panel, detail) {
      const total = detail?.recordCount ?? records.length;
      let pageOffset = 0, page = records, request = 0;
      const fields = Object.keys(records[0] || {});
      if (!fields.length) return;
      const table = element('table');
      const th = element('thead'),
        head = element('tr');
      for (const f of fields) head.append(element('th', '', f));
      th.append(head);
      const body = element('tbody');
      table.append(th, body);
      container.append(table);
      let prev = -1;
      const render = () => {
        const first = clamp(Math.floor(container.scrollTop / 20) - 2, 0, total - 1);
        const last = Math.min(total, first + 24);
        if (first < pageOffset || last > pageOffset + page.length) {
          const revision = ++request;
          const offset = Math.max(0, first - 12);
          this.call('inspect', { streamId: panel.st.id, time: detail.time, recordOffset: offset, recordLimit: 64 })
            .then(next => {
              if (panel.lastDetail !== detail || revision !== request || !container.isConnected ||
                  next?.timeslot !== detail.timeslot || next?.recordCount !== total ||
                  next?.recordOffset !== offset || !next.records?.length) return;
              pageOffset = offset;
              page = next.records;
              prev = -1;
              render();
            }).catch(error => { if (panel.lastDetail === detail) this.setStatus(error.message); });
          return;
        }
        request++;
        if (first === prev) return;
        prev = first;
        body.replaceChildren();
        const pad = (n) => {
          if (!n) return;
          const row = element('tr'),
            cell = element('td');
          cell.colSpan = fields.length;
          cell.style.height = n * 20 + 'px';
          row.append(cell);
          body.append(row);
        };
        pad(first);
        for (let i = first; i < last; i++) {
          const tr = element('tr');
          for (const f of fields) {
            const text = this.valueText(page[i - pageOffset][f]);
            const td = element('td', '', text);
            td.title = text;
            tr.append(td);
          }
          body.append(tr);
        }
        pad(total - last);
      };
      container.onscroll = render;
      render();
    }
    valueText(v, id) {
      if (typeof v === 'number' && finite(v) && this.signalModes.get(id) !== 'hex')
        return Number.isSafeInteger(v) ? String(v) : num(v);
      if (this.signalModes.get(id) === 'hex' && Number.isInteger(Number(v)))
        return '0x' + Number(v).toString(16);
      if (v && typeof v === 'object') return Array.isArray(v) ? v.join(', ') : JSON.stringify(v);
      return String(v);
    }
    // The ruler defines the time grid for the whole right column, including images and empty rows.
    timelinePosition(event, captured = false) {
      if (event.target.closest('button,input,select,textarea,a,.sv-left,.sv-cell,.sv-grip,.sv-diagnostic'))
        return null;
      const rect = this.ruler.getBoundingClientRect();
      if (!rect.width || (!captured && (event.clientX < rect.left || event.clientX >= rect.right))) return null;
      const slot = event.target.closest('.sv-plot');
      return {
        rect,
        fraction: clamp((event.clientX - rect.left) / rect.width, 0, 1),
        track: slot && this.navigationTracks.get(slot),
      };
    }
    clearTimelineHover() {
      if (this.hover == null && !this.hoverTrack && !this.pointerLookup) return;
      this.hover = null;
      this.hoverTrack = null;
      this.pointerLookup = null;
      this.queueDraw();
    }
    bindTimelineWheel() {
      const onWheel = e => {
        const rect = this.ruler.getBoundingClientRect();
        if (!rect.width || e.clientX < rect.left) return;
        // Resize handles span column boundaries. Route wheel input by its position.
        e.preventDefault();
        if (this.dragging || e.clientX >= rect.right) return;
        const fraction = (e.clientX - rect.left) / rect.width;
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rect.width : 1;
        const pan = e.shiftKey || (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY));
        if (!e.deltaY && !(pan && e.deltaX)) return;
        if (pan) {
          const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
          this.navigate(this.start + ((d * unit) / rect.width) * this.span, this.span, false);
        } else {
          const delta = clamp(e.deltaY * unit, -250, 250);
          // WheelEvent has no device ID. Preserve continuous precision input and
          // halve the old logarithmic gain for detents and line/page scrolling.
          const coarse = e.ctrlKey ? 0 : e.deltaMode === 1 || e.deltaMode === 2 ? 1 :
            clamp((Math.abs(delta) - 12) / 28, 0, 1);
          this.zoom(Math.exp(-delta * (0.0045 - 0.0015 * coarse)), fraction, false);
        }
        if (this.uiEventVersion === UI_EVENT_VERSION) this.sendUiEvent('wheel', {
          deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, anchor: fraction,
          action: pan ? 'pan' : 'zoom', start: this.start, span: this.span, viewportRevision: this.revision,
          ...mouseModifiers(e),
        });
        this.rememberView();
      };
      for (const surface of [this.scroll, this.rulerRow, this.split])
        this.listen(surface, 'wheel', onWheel, { passive: false });
    }
    bindTimeline(surface) {
      let lastClickTrack, previousClickTrack;
      for (const phase of ['down', 'move', 'up', 'cancel']) {
        this.listen(surface, 'pointer' + phase, e => {
          if (this.uiEventVersion !== UI_EVENT_VERSION) return;
          const position = this.timelinePosition(e, surface.hasPointerCapture?.(e.pointerId));
          if (!position) return;
          const {fraction, track} = position;
          this.sendUiEvent('pointer', {phase, pointerId: e.pointerId, pointerType: e.pointerType,
            button: e.button, buttons: e.buttons, anchor: fraction, time: this.start + fraction * this.span,
            streamId: track?.st?.id, signalId: track?.ids.includes(this.activeSignal) ? this.activeSignal : track?.ids[0],
            ...mouseModifiers(e)});
        }, {capture: true, passive: true});
      }
      this.listen(surface, 'contextmenu', e => { if (this.timelinePosition(e)) e.preventDefault(); });
      this.listen(surface, 'pointermove', (e) => {
        if (this.dragging) return;
        const position = this.timelinePosition(e);
        if (!position) return this.clearTimelineHover();
        const { fraction, track } = position;
        this.hover = this.start + fraction * this.span;
        this.hoverY = e.clientY;
        this.hoverTrack = track;
        this.pointerShiftKey = e.shiftKey;
        if (track?.ids.length) {
          const warnings = new Set();
          for (const batch of this.trackRanges(track)) {
            const column = Math.floor((this.hover - batch.t0) / batch.dt);
            for (const r of batch.ranges)
              if (r.what < 16 || r.what === 22) {
                if (r.x <= column && column < Math.max(r.x + 1, r.end)) warnings.add(rangeLabels.get(r.what));
              }
          }
          track.slot.title = [...warnings].filter(Boolean).join(' · ');
        }
        this.readPointerAtHover();
        this.queueDraw();
      });
      this.listen(surface, 'pointerleave', () => {
        if (!this.dragging) this.clearTimelineHover();
      });
      this.listen(surface, 'pointerdown', e => {
        const selectRange = e.button === 2;
        if ((!selectRange && e.button !== 0) || e.isPrimary === false || this.dragging) return;
        previousClickTrack = lastClickTrack;
        lastClickTrack = null;
        const position = this.timelinePosition(e);
        if (!position) return;
        this.timelineContextGesture = selectRange;
        this.root.focus({ preventScroll: true });
        this.closeMenu();
        const { rect, track } = position;
        const start = this.start,
          span = this.span,
          scrollTop = this.scroll.scrollTop;
        const x = e.clientX,
          y = e.clientY;
        let axis;
        this.cancelTimeDrag = () => { axis = 'cancelled'; this.timeSelection = null; this.queueDraw(); };
        this.dragging = true;
        if (track?.st && !track.info && !selectRange) this.selectTrack(track);
        const move = (ev) => {
          const dx = ev.clientX - x,
            dy = ev.clientY - y;
          if (!axis) {
            if (selectRange && Math.abs(dx) > 3) axis = 'horizontal';
            if (!selectRange && Math.max(Math.abs(dx), Math.abs(dy)) > 3)
              axis = Math.abs(dx) >= Math.abs(dy) ? 'horizontal' : 'vertical';
          }
          if (axis === 'horizontal') {
            if (selectRange) {
              const wall = px => start + clamp((px-rect.left)/rect.width,0,1)*span;
              this.timeSelection = [wall(x),wall(ev.clientX)].sort((a,b)=>a-b);
              this.queueDraw();
            } else this.navigate(start - dx * span / rect.width, span);
          } else if (axis === 'vertical' && surface === this.scroll && ev.pointerType !== 'touch')
            this.scroll.scrollTop = scrollTop - dy;
        };
        this.drag(e, move, (ev) => {
          this.dragging = false;
          this.cancelTimeDrag = null;
          if (ev.type !== 'pointerup') { this.timeSelection = null; this.queueDraw(); return; }
          // Some platforms coalesce the last move with the release.
          move(ev);
          if (axis) {
            const range = this.timeSelection;
            this.timeSelection = null;
            if (range && range[1] > range[0]) this.navigate(range[0],range[1]-range[0]);
            this.queueDraw();
            return;
          }
          if (selectRange) return;
          lastClickTrack = track;
          const time = this.start + clamp((ev.clientX - rect.left) / rect.width, 0, 1) * this.span;
          if (track?.timeSlotScopeId != null) {
            this.selectTrack(track);
            const batch = this.ranges.get(track.timeSlotScopeId);
            const dt = batch?.dt ?? this.span / rect.width;
            const origin = batch?.t0 ?? this.start;
            const start = origin + Math.floor((time - origin) / dt) * dt;
            this.moveTimeSlot('at', {
              time, pixel: { start: Math.max(this.start, start), end: Math.min(this.start + this.span, start + dt) },
            });
          } else if (ev.shiftKey || this.flags.snap) {
            const signalId = this.snapSignalAt(track, time, ev.clientY);
            this.lookup('transition', 'snap', time, signalId);
          } else this.setMarker(time);
        }, e.button);
      });
      this.listen(surface, 'dblclick', e => {
        // Pointer capture retargets the native double-click to the stable scroll surface.
        const track = lastClickTrack;
        if (e.button !== 0 || !track || track.disposed ||
            track.timeSlotScopeId != null || previousClickTrack !== track) return;
        const position = this.timelinePosition(e);
        if (!position || (position.track && position.track !== track)) return;
        const { rect, fraction } = position;
        const time = this.start + fraction * this.span;
        const frame =
          track.st && this.filmHit(track, time, e.clientY - track.canvas.getBoundingClientRect().top);
        if (frame) {
          this.openMedia(track.st, 'image', frame.time);
          return;
        }
        const id = track.ids.includes(this.activeSignal) ? this.activeSignal : track.ids[0];
        if (this.names.get(this.signalMap.get(id)?.graphType) === 'xy' && e.clientX - rect.left < 36)
          this.scaleEditor(id);
      });
    }
    selectedTransitionSignal() {
      const signal = this.signalMap.get(this.activeSignal);
      if (signal && !signal.view) return this.activeSignal;
    }
    pointerValueSignal(id) {
      const signal = this.signalMap.get(id);
      const type = this.names.get(signal?.graphType);
      if (signal && type && !signal.view && !signal.infoOnly && type !== 'tags' && type !== 'filmstrip') return id;
    }
    snapSignalAt(track, time, clientY) {
      if (!track?.ids.length) return;
      if (track.ids.length === 1) return this.pointerValueSignal(track.ids[0]);
      const ids = track.ids.filter(id => this.pointerValueSignal(id));
      const h = track.canvas.clientHeight;
      if (ids.length < 2 || !h || !this.w) return ids[0];
      const dt = this.span / this.w;
      const x = Math.floor((time - this.start) / dt + 1e-9);
      const y = clientY - track.canvas.getBoundingClientRect().top;
      let closest = ids[0], distance = Infinity;
      for (const id of ids) {
        if (this.names.get(this.signalMap.get(id).graphType) !== 'xy') continue;
        const block = this.blocks.get(id), projection = block?.projection;
        if (!projection || projection.start !== this.start || projection.dt !== dt) continue;
        const points = projection.pts;
        let lo = 0, hi = points.length;
        // Find the vertical stroke or held sample at the pointer's display column.
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (points[mid].x <= x) lo = mid + 1;
          else hi = mid;
        }
        const point = points[lo - 1];
        if (!point) continue;
        const vertical = point.x === x && !point.carry;
        const edge = rasterPosition(block, block.width, this.start, dt);
        const hold = projection.steps && point.x < x && (lo < points.length || block.continuesRight && x < edge);
        if (!vertical && !hold) continue;
        const { pixel } = this.waveformScale(block, id, h);
        const next = points[lo];
        let top = pixel(vertical ? point.high : point.next);
        if (!vertical && next?.arrival !== undefined)
          top += (pixel(next.arrival) - top) * ((x - point.x) / (next.x - point.x));
        const bottom = vertical ? pixel(point.low) : top;
        const gap = Math.max(0, top - y, y - bottom);
        if (gap < distance) {
          closest = id;
          distance = gap;
        }
      }
      return closest;
    }
    readPointerAtHover() {
      const track = this.hoverTrack;
      const signalId = this.pointerSnapEnabled()
        ? this.snapSignalAt(track, this.hover, this.hoverY)
        : this.pointerValueSignal(track?.ids.includes(this.activeSignal) ? this.activeSignal : track?.ids[0]);
      this.cursorReadout(signalId, this.hover);
    }
    pointerSnapEnabled() {
      return !!(this.pointerShiftKey || this.flags.snap);
    }
    updatePointerSnap(shiftKey) {
      this.pointerShiftKey = shiftKey;
      const lookup = this.pointerLookup;
      if (!lookup || lookup.snapping === this.pointerSnapEnabled()) return;
      this.readPointerAtHover();
      this.queueDraw();
    }
    async cursorReadout(signalId, time) {
      if (!this.sessionId || this.disposed) return;
      const snapping = this.pointerSnapEnabled();
      let lookup = this.pointerLookup;
      if (!lookup || lookup.track !== this.hoverTrack || lookup.signalId !== signalId ||
          lookup.snapping !== snapping)
        this.pointerLookup = lookup = { track: this.hoverTrack, signalId, snapping };
      lookup.latestTime = time;
      if (lookup.busy || !signalId) return;
      lookup.busy = true;
      let requested;
      do {
        requested = lookup.latestTime;
        try {
          let position = requested;
          if (snapping) {
            const edge = await this.call('transition', { signalId, time: requested, mode: 'snap' });
            if (this.pointerLookup !== lookup) return;
            if (finite(edge?.time)) {
              const next = transitionWithHysteresis(lookup.snappedTime, edge.time, lookup.latestTime);
              if (next !== lookup.snappedTime) {
                lookup.snappedTime = next;
                this.queueDraw();
              }
            }
            position = lookup.snappedTime;
            if (!finite(position)) continue;
          }
          const value = await this.call('cursor', { signalId, time: position });
          if (this.pointerLookup !== lookup) return;
          lookup.readout = { time: position, value };
          this.queueDraw();
        } catch (e) {
          if (this.pointerLookup !== lookup) return;
          if (lookup.latestTime === requested) this.setStatus(e.message);
        }
      } while (lookup.latestTime !== requested);
      lookup.busy = false;
    }
    setMarker(time, scroll = false) {
      if (!finite(time)) return;
      this.markerPositionSet = true;
      this.markerLookup = null;
      this.markerRevision = (this.markerRevision || 0) + 1;
      this.displayMarker(time, scroll, true);
      this.rememberView();
      if (this.playingMedia) return this.togglePlayback(this.playingMedia.stream, 'seek', time);
      // A pending pause can still acknowledge the position of the old clock.
      if (this.mediaCommand) this.mediaCommand.marker = time;
    }
    displayMarker(time, scroll, seek = false) {
      this.marker = time;
      if (this.options?.focused && this.signalMap.get(this.activeSignal)?.view) this.refreshViewport(false);
      for (const streamId of this.floatStreams)
        this.post('mediaTime', {
          streamId,
          time,
          ...(seek ? { seek: true } : {}),
          playing: this.player?.playing === true && this.player.streamId === streamId,
        });
      if (scroll && (time < this.start || time >= this.start + this.span))
        this.navigate(time - this.span / 2, this.span, seek);
      this.inspect();
      this.queueDraw();
      this.statusLayout();
    }
    inspect() {
      this.inspectGen = (this.inspectGen || 0) + 1;
      if (this.inspectQueued || !finite(this.marker) || !this.sessionId) return;
      this.inspectQueued = true;
      queueMicrotask(() => {
        this.inspectQueued = false;
        if (!this.sessionId || this.disposed || !finite(this.marker)) return;
        const time = this.marker,
          gen = this.inspectGen, session = this.sessionId;
        if (this.flags.labels)
          for (const id of new Set(this.tracks.flatMap((t) => t.ids))) {
            if (this.names.get(this.signalMap.get(id)?.graphType) !== 'xy') continue;
            this.call('cursor', { signalId: id, time })
              .then((r) => {
                if (this.inspectGen === gen && this.sessionId === session) {
                  this.markerValues.set(id, { time, value: r });
                  this.queueDraw();
                }
              })
              .catch(() => {});
          }
        for (const p of this.panels.values())
          if (!this.options?.focused && !p.st.headingOnly && !p.st.error && p.st.status !== 'loading')
            this.queueInspection(p.st.id, time, gen);
      });
    }
    queueInspection(streamId, time, generation) {
      const markerRevision = this.markerRevision;
      let job = this.detailJobs.get(streamId);
      if (job) {
        job.pending = { time, generation, markerRevision };
        return;
      }
      job = { pending: null };
      this.detailJobs.set(streamId, job);
      const panel = this.panels.get(streamId);
      const params = { streamId, time };
      if (panel?.st.kind === 'image' && !this.options?.blockLayout) {
        if (panel.previewSize) params.previewSize = panel.previewSize;
        else params.includeImage = false;
      }
      if (this.options?.blockLayout && panel?.st.kind === 'values' && this.capable('inspectPaging')) {
        params.recordOffset = 0;
        params.recordLimit = 64;
      }
      this.call('inspect', params)
        .then((result) => {
          if (this.markerRevision !== markerRevision) return;
          const playingHere =
            this.player?.playing &&
            finite(this.marker) &&
            this.marker >= time &&
            this.marker <= (result?.end ?? time);
          if (this.inspectGen !== generation && !playingHere) return;
          this.details.set(streamId, result);
          this.updateDetail(this.panels.get(streamId));
          this.statusLayout();
          this.queueDraw();
        })
        .catch((err) => {
          if (this.inspectGen === generation) this.setStatus(err.message);
        })
        .finally(() => {
          if (this.detailJobs.get(streamId) !== job) return;
          this.detailJobs.delete(streamId);
          if (job.pending && job.pending.markerRevision === this.markerRevision &&
              this.panels.has(streamId) && this.sessionId)
            this.queueInspection(streamId, job.pending.time, job.pending.generation);
        });
    }
    lookup(method, mode, time = this.marker ?? this.start, clickedSignal) {
      let params;
      if (method === 'navigate') {
        params = { streamIds: this.visibleIds(), mode, time };
      } else {
        const signalId = mode === 'snap' ? clickedSignal : this.selectedTransitionSignal();
        if (!signalId) {
          if (mode === 'snap') this.markerLookup = null;
          return;
        }
        params = { signalId, mode, time };
      }
      const pointer = this.pointerLookup;
      const previous = mode === 'snap' && pointer?.snapping && pointer.signalId === clickedSignal
        ? pointer.snappedTime : undefined;
      this.markerLookup = params;
      return this.call(method, params)
        .then((r) => {
          if (this.markerLookup === params && finite(r?.time)) {
            const position = mode === 'snap' ? transitionWithHysteresis(previous, r.time, time) : r.time;
            if (method === 'navigate' && Math.abs(time) === Number.MAX_VALUE) {
              this.navigate(mode === 'next' ? position : position - this.span + this.span / this.w, this.span);
            }
            this.setMarker(position, true);
          }
        })
        .catch((e) => { if (this.markerLookup === params) this.setStatus(e.message); });
    }
    async queryTimeSlot(scopeId, mode, time, pixel) {
      if (this.capable('timeSlot')) {
        try {
          return await this.call('timeSlot', { scopeId, mode, time, ...pixel });
        } catch (err) {
          if (err.code !== 'unsupportedFormat') throw err;
        }
      }
      // Sources that only publish raster ranges can still select their visible boxes.
      const batch = this.ranges.get(scopeId);
      let best = null;
      for (const r of batch?.ranges || []) {
        if (r.what !== 23) continue;
        const start = batch.t0 + r.x * batch.dt, end = batch.t0 + r.end * batch.dt;
        if (mode === 'at') {
          if (time >= start && time < (r.x === r.end ? start + batch.dt : end)) return { time: start, end };
        } else if ((mode === 'next' && start > time && (!best || start < best.time)) ||
                   (mode === 'previous' && start < time && (!best || start > best.time))) {
          best = { time: start, end };
        }
      }
      return best;
    }
    async moveTimeSlot(mode, { time: clickedTime, pixel, delta = 0 } = {}) {
      const scopeId = this.activeTimeSlotScope, streamId = this.activeStream;
      let actions = this.timeSlotActions.get(streamId);
      if (!actions || actions.scopeId !== scopeId) {
        actions = { scopeId };
        this.timeSlotActions.set(streamId, actions);
      }
      // Each group resolves its own clicks and steps in order. Only the latest command owns the shared marker.
      const continueSteps = this.markerLookup?.scopeId === scopeId;
      const markerRequest = this.markerLookup = { scopeId };
      const initialTime = this.marker ?? this.start;
      const move = async () => {
        if (this.timeSlotActions.get(streamId) !== actions) return;
        // Returning from a signal starts a new step sequence at the visible marker.
        if (!continueSteps) actions.time = undefined;
        const time = clickedTime ?? (actions.time ?? initialTime) + delta;
        const current = this.timeSlotHighlights.get(streamId);
        if (delta) {
          // Fine steps keep the exact pixel position, even inside a slot or a gap.
          actions.time = time;
          if (this.markerLookup === markerRequest) this.setMarker(time, true);
          if (!current || (current.scopeId === scopeId &&
              (time === current.time || (time > current.time && time < current.end)))) return;
        }
        const slot = await this.queryTimeSlot(scopeId, mode, time, pixel);
        if (this.timeSlotActions.get(streamId) !== actions) return;
        if (slot || mode === 'at') {
          const highlight = clickedTime != null && slot
            ? current?.scopeId !== scopeId || current?.time !== slot.time
            : current != null;
          if (highlight) this.timeSlotHighlights.set(streamId, { scopeId, ...slot });
          else this.timeSlotHighlights.delete(streamId);
          actions.time = delta ? time : slot?.time ?? time;
          this.queueDraw();
        }
        if (!delta && this.markerLookup === markerRequest && actions.time != null)
          this.setMarker(actions.time, mode !== 'at');
      };
      const next = actions.pending ? actions.pending.then(move) : move();
      const pending = next.catch(err => {
        if (this.timeSlotActions.get(streamId) === actions) this.setStatus(err.message);
      });
      actions.pending = pending;
      await pending;
      if (actions.pending === pending && this.timeSlotActions.get(streamId) === actions)
        this.timeSlotActions.delete(streamId);
    }
    keydown(e) {
      if (e.target.closest('input,select,textarea,form')) return;
      if (e.key === 'Escape') {
        this.cancelTimeDrag?.();
        this.closeMenu();
        return;
      }
      if (this.menu) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const options = [...this.menu.querySelectorAll('button')].filter(b => b.offsetHeight);
          const i = options.indexOf(document.activeElement);
          options[(i + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length]?.focus();
        }
        return;
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const rows = [];
        for (const p of this.panels.values()) {
          const tracks = p.tracks.filter((t) =>
            t.timeSlotScopeId != null || (!t.info && (!t.singleSignal || t.ids.length)));
          if (tracks.length) rows.push(...tracks);
          else rows.push({ st: p.st, el: p.name, ids: [] });
        }
        if (rows.length) {
          e.preventDefault();
          let index = rows.findIndex((t) => t.st.id === this.activeStream &&
            t.timeSlotScopeId === this.activeTimeSlotScope && t.singleSignal === this.activeLaneSignal);
          if (index < 0) {
            const first = rows.findIndex((t) => t.st.id === this.activeStream);
            if (first >= 0) index = first - 1;
          }
          const track = rows[clamp(index + (e.key === 'ArrowDown' ? 1 : -1), 0, rows.length - 1)];
          this.selectTrack(track);
          track.el.scrollIntoView({ block: 'nearest' });
        }
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const f = e.key === 'ArrowRight';
        if (e.shiftKey) {
          const delta = ((f ? 1 : -1) * this.span) / this.w;
          if (this.activeTimeSlotScope != null) this.moveTimeSlot('at', { delta });
          else this.setMarker((this.marker ?? this.start) + delta, true);
        } else if (this.activeTimeSlotScope != null) this.moveTimeSlot(f ? 'next' : 'previous');
        else this.action(f ? 'nextEdge' : 'prevEdge');
      } else if (e.key === '+' || e.key === '=') this.action('in');
      else if (e.key === '-') this.action('out');
      else if (e.key === 'Home') this.action('fit');
      else if (e.key === 'End') this.action('end');
    }
    queueDraw() {
      if (!this.disposed && !this.raf)
        this.raf = requestAnimationFrame(() => {
          this.raf = 0;
          this.draw();
        });
    }
    loadFilmImage(id, src) {
      const image = new Image();
      const frame = { image, state: 'loading' };
      const settle = (ready) => {
        if (frame.state !== 'loading') return;
        frame.state = ready ? 'ready' : 'error';
        image.onload = image.onerror = null;
        if (
          this.blocks.get(id)?.filmImages?.get(src) === frame ||
          this.pendingFilmstrips.get(id)?.filmImages.get(src) === frame
        ) this.queueDraw();
      };
      image.decoding = 'async';
      image.onload = () => image.decode().then(() => settle(true), () => settle(false));
      image.onerror = () => settle(false);
      image.src = src;
      return frame;
    }
    prepareFilmstrip(id, block) {
      const displayed = this.blocks.get(id);
      const pending = this.pendingFilmstrips.get(id);
      block.filmImages = new Map();
      for (const { src } of block.items) {
        if (!safeImage(src) || block.filmImages.has(src)) continue;
        const cached = pending?.filmImages.get(src) || displayed?.filmImages?.get(src);
        block.filmImages.set(src, cached && cached.state !== 'error' ? cached : this.loadFilmImage(id, src));
      }
      releaseFilmImages(pending, displayed, block);
      if (block.items.length && displayed?.filmPainted) {
        this.pendingFilmstrips.set(id, block);
      } else {
        // Show the first raster progressively. A confirmed empty raster clears the lane.
        this.pendingFilmstrips.delete(id);
        releaseFilmImages(displayed, block);
        this.blocks.set(id, block);
      }
    }
    publishFilmstrips() {
      for (const [id, block] of this.pendingFilmstrips) {
        const displayed = this.blocks.get(id);
        if (block.revision !== this.revision || this.activeSignals.get(id) !== block.requestId) {
          releaseFilmImages(block, displayed);
          this.pendingFilmstrips.delete(id);
          continue;
        }
        let loading = false;
        let ready = false;
        for (const frame of block.filmImages.values()) {
          if (frame.state === 'loading') {
            loading = true;
            break;
          }
          if (frame.state === 'ready') ready = true;
        }
        if (loading) continue;
        if (ready) {
          releaseFilmImages(displayed, block);
          this.blocks.set(id, block);
        }
        this.pendingFilmstrips.delete(id);
      }
    }
    clearFilmstrips() {
      for (const block of this.pendingFilmstrips.values()) releaseFilmImages(block);
      this.pendingFilmstrips.clear();
      for (const block of this.blocks.values()) releaseFilmImages(block);
    }
    theme() {
      const css = getComputedStyle(this.root);
      const pick = (v, f) => css.getPropertyValue(v).trim() || f;
      return {
        text: pick('--vscode-editor-foreground', '#ccd2dc'),
        muted: pick('--vscode-descriptionForeground', '#969ea9'),
        bg: pick('--vscode-editor-background', '#1f242a'),
        border: pick('--vscode-panel-border', '#434950'),
        guide: pick('--vscode-editorIndentGuide-background1', '#363d45'),
        accent: pick('--vscode-focusBorder', '#007acc'),
        font: css.fontFamily || 'sans-serif',
      };
    }
    draw() {
      // Publish decoded crops on the same animation frame that paints them and updates hit geometry.
      this.publishFilmstrips();
      const palette = this.theme();
      const dt = this.span / this.w;
      const ticks = this.timeRuler.draw(palette, dt);
      const bounds = this.scroll.getBoundingClientRect();
      for (const track of this.tracks) {
        const rect = track.el.getBoundingClientRect();
        if (rect.bottom < bounds.top || rect.top > bounds.bottom) continue;
        track.draw(palette, ticks, dt);
      }
    }
    trackRanges(track) {
      const marked = new Set(),
        result = [];
      for (const scope of track.rangeScopeIds || []) {
        const batch = this.ranges.get(scope);
        if (!batch || marked.has(scope)) continue;
        marked.add(scope);
        result.push(batch);
      }
      for (const id of track.ids) {
        const block = this.blocks.get(id);
        if (!block) continue;
        for (const scope of this.signalMap.get(id)?.rangeScopeIds || []) {
          const batch = block.scopes?.get(scope);
          if (
            marked.has(scope) ||
            !batch ||
            batch.requestId !== block.requestId ||
            batch.dataRevision !== block.dataRevision
          )
            continue;
          marked.add(scope);
          result.push(batch);
        }
      }
      return result;
    }
    drawRanges(ctx, block, h, dt, quality, selected, rangeTypes, timeSlots = false) {
      let selectedX, selectedEnd;
      if (!quality && selected && finite(selected.time) && finite(selected.end) &&
          selected.time < block.t0 + block.width * block.dt &&
          (selected.end > block.t0 || (selected.time === selected.end && selected.time === block.t0))) {
        selectedX = Math.max(0, Math.floor((selected.time - block.t0) / block.dt));
        selectedEnd = selected.time === selected.end ? selectedX
          : Math.min(block.width, Math.ceil((selected.end - block.t0) / block.dt));
      }
      for (const r of block.ranges) {
        if (rangeTypes && !rangeTypes.has(r.what)) continue;
        if ((r.what < 16 || r.what === 22) !== quality) continue;
        if (r.what === 23 ? !timeSlots : !this.layerEnabled('range:' + r.what)) continue;
        const col = rangeColours.get(r.what);
        if (!col) continue;
        const a = Math.floor(rasterPosition(block, r.x, this.start, dt)),
          b = Math.ceil(rasterPosition(block, r.end, this.start, dt));
        ctx.fillStyle = col;
        if (r.what === 23) {
          const width = r.x === r.end ? 1 : Math.max(1, b - a);
          if (r.x === selectedX && r.end === selectedEnd) {
            ctx.fillStyle = '#aaaaaa30';
            ctx.fillRect(a, 0, width, h);
          }
          if (width === 1) {
            ctx.fillStyle = col;
            ctx.fillRect(a, 0, 1, h);
          } else {
            ctx.strokeStyle = col;
            ctx.strokeRect(a + 0.5, 0.5, width - 1, Math.max(0, h - 1));
          }
        } else if (r.what === 18 || r.what === 6) {
          ctx.strokeStyle = r.what === 6 ? '#f14c4c' : col;
          ctx.strokeRect(a + 0.5, 0.5, Math.max(1, b - a), Math.max(0, h - 1));
        } else if (r.what === 19 || r.what === 20 || r.what === 21) {
          ctx.fillRect(a, 0, 1, h);
          if (r.what !== 19) {
            ctx.beginPath();
            ctx.moveTo(a, 0);
            ctx.lineTo(a + (r.what === 20 ? 6 : -6), 4);
            ctx.lineTo(a, 8);
            ctx.fill();
          }
        } else {
          ctx.fillRect(a, 0, Math.max(1, b - a), h);
          if (r.what === 5) {
            ctx.fillStyle = '#f14c4c';
            ctx.fillRect(a, 0, 1, h);
          }
        }
      }
    }
    waveformScale(block, id, h) {
      const scale = this.scales.get(this.scaleKey(id)),
        min = scale?.min ?? block.min,
        max = scale?.max ?? block.max,
        pad = 7;
      const pixel = (y) =>
        clamp(
          Math.round(
            pad +
              (1 - (block.min + ((block.max - block.min) * y) / 4095 - min) / (max - min)) *
                (h - 2 * pad - 1),
          ),
          0,
          h - 1,
        );
      return { min, max, pixel };
    }
    drawXY(ctx, block, id, w, h, palette, track) {
      if (block.min >= block.max) return;
      const dt = this.span / this.w, steps = this.drawModes.get(id) !== 'Discrete';
      const zoomPreview = block.points.length > 0 && block.revision !== this.revision && block.dt > dt;
      const previewWidth = steps && zoomPreview ? w : 0;
      const projection = block.projection;
      if (!projection || projection.start !== this.start || projection.dt !== dt ||
          projection.steps !== steps || projection.previewWidth !== previewWidth) {
        block.projection = { start: this.start, dt, steps, previewWidth,
          pts: projectedPoints(block, this.start, dt, steps, previewWidth) };
      }
      const pts = block.projection.pts;
      const { min, max, pixel: sy } = this.waveformScale(block, id, h);
      const signalColour = this.colours.get(id) || colours[0];
      const c = zoomPreview ? `color-mix(in srgb, ${signalColour} 65%, transparent)` : signalColour;
      const showOverflow = this.layerEnabled('range:4'), showClipping = this.layerEnabled('range:22');
      const strokes = new XyStrokeBatch(ctx, Boolean(previewWidth));
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i],
          next = pts[i + 1];
        if (p.x >= w) break;
        if (next?.x < 0) continue;
        const overflow = p.overflow && showOverflow;
        const clip = showClipping ? p.clip : 0;
        const colour = overflow ? '#f14c4c' : c;
        const y = sy(p.next);
        if (p.x >= 0 && !p.carry) {
          const top = p.high === p.next ? y : sy(p.high), bottom = p.low === p.next ? y : sy(p.low);
          const clipTop = clip & 0x2a, clipBottom = clip & 0x15;
          if (!overflow && (clipTop || clipBottom)) {
            const from = top + (clipTop ? 1 : 0),
              to = bottom - (clipBottom ? 1 : 0);
            if (to >= from) strokes.vertical(p.x, from, to, colour);
            if (p.x % 7 < 4) {
              if (clipTop) strokes.vertical(p.x, top, top, '#f0a347');
              if (clipBottom) strokes.vertical(p.x, bottom, bottom, '#f0a347');
            }
          } else strokes.vertical(p.x, top, bottom, colour);
        }
        if (next?.arrival !== undefined) {
          // Clip before stroking: a deep zoom can place either end far outside the canvas.
          const left = Math.max(-1, p.x + (!overflow && (clip & 48) ? 0.5 : 0));
          const right = Math.min(w, next.x - (!overflow && showClipping && (next.clip & 15) ? 0.5 : 0));
          strokes.slope(p.x, y, next.x, sy(next.arrival), colour, left, right);
          continue;
        }
        const last = next ? next.x : block.continuesRight
          ? Math.ceil(rasterPosition(block, block.width, this.start, dt))
          : p.x + 1;
        const first = Math.max(0, p.x + 1),
          end = Math.min(w, last);
        if (end > first && steps) {
          const dashed = Boolean(clip & 48) && !overflow;
          strokes.horizontal(first, end, y, dashed ? '#f0a347' : colour, dashed);
        }
      }
      strokes.flush();
      if (zoomPreview && track && strokes.colour !== undefined) track.zoomPreview = true;
      if ((track?.ids.includes(this.activeSignal) ? this.activeSignal : track?.ids[0]) === id) {
        ctx.font = '10px ' + palette.font;
        ctx.fillStyle = palette.text;
        ctx.fillText(num(max), 3, 10);
        ctx.fillText(num(min), 3, h - 3);
      }
    }
    drawItems(ctx, b, id, w, h, palette, kind, track) {
      const dt = this.span / this.w;
      if (kind === 'filmstrip') {
        const dpr = ctx.getTransform?.().a || 1;
        for (let i = 0; i < b.items.length; i++) {
          const item = b.items[i];
          const rect = filmRect(b, i, this.start, dt, h, dpr);
          const frame = b.filmImages.get(item.src);
          if (!rect || rect.x + rect.width <= 0 || rect.x >= w || frame?.state !== 'ready') continue;
          const { x, width, sourceWidth } = rect;
          ctx.drawImage(
            frame.image, item.sourceX ?? 0, 0, sourceWidth, item.sourceHeight ?? item.height,
            x, 0, width, h,
          );
          b.filmPainted = true;
          (track.filmHits ??= []).push({ x, end: x + width, item, time: filmTime(b, item) });
        }
        return;
      }
      for (const item of b.items) {
        const column = Number(item.x ?? 0),
          x = Math.floor(rasterPosition(b, column, this.start, dt)),
          end = Math.ceil(rasterPosition(b, item.x2 ?? column + Number(item.width || 1), this.start, dt));
        if (end < 0 || x > w) continue;
        const interval = end > x + 1 && (kind !== 'slices' || this.drawModes.get(id) !== 'Discrete');
        ctx.fillStyle =
          kind === 'tags' ? (item.streamId ? '#8f9dd3' : '#d4a34d') : this.colours.get(id) || colours[0];
        if (interval) {
          ctx.globalAlpha = 0.24;
          ctx.fillRect(x, 3, Math.max(1, end - x), h - 6);
          ctx.globalAlpha = 1;
        }
        ctx.fillRect(x, 2, 2, h - 4);
        ctx.fillStyle = palette.text;
        const name = String(item.text ?? item.label ?? '');
        const source = item.sourceLabel ?? item.streamId;
        const text = kind === 'tags' && source ? `${source} · ${name}` : name;
        ctx.fillText(text, x + 5, Math.max(13, h / 2 + 4));
      }
    }
    drawCursors(ctx, w, h, t) {
      if (this.timeSelection) {
        ctx.fillStyle = '#6699cf45';
        const [a,b] = this.timeSelection.map(v=>(v-this.start)*w/this.span);
        ctx.fillRect(a,0,b-a,h);
      }
      const draw = (time, color) => {
        if (!finite(time)) return;
        const x = Math.floor(((time - this.start) / this.span) * w);
        ctx.fillStyle = color;
        ctx.fillRect(x, 0, 1, h);
      };
      const snapping = this.pointerSnapEnabled();
      const lookup = this.pointerLookup;
      const pointer = snapping ? lookup?.snappedTime : this.hover;
      if (this.flags.cursor) draw(pointer, '#f46764');
      if (this.flags.guides && t && this.hoverTrack === t && finite(this.hoverY)) {
        ctx.fillStyle = '#ef7167';
        ctx.fillRect(0, Math.floor(this.hoverY - t.canvas.getBoundingClientRect().top), w, 1);
      }
      if (this.flags.marker) draw(this.marker, '#57ba70');
      if (t && this.flags.labels && this.flags.cursor && t === this.hoverTrack && lookup?.readout &&
          (!snapping || lookup.readout.time === pointer)) {
        const { signalId: id, readout } = lookup;
        const val = readout.value, reference = this.markerValues.get(id);
        const marker = reference?.time === this.marker ? reference?.value : null;
        const labelX = ((readout.time - this.start) / this.span) * w + 5;
        if (val) {
          const unit = val.unit || '',
            v = this.valueText(val.display ?? val.value, id);
          let label = v + (unit ? ' ' + unit : '');
          if (marker && finite(val.value) && finite(marker.value))
            label += '   Δ ' + num(val.value - marker.value) + (unit ? ' ' + unit : '');
          if (val.cycles != null) label += '   ' + String(val.cycles) + ' cycles';
          ctx.fillStyle = '#ef8984';
          ctx.fillText(
            label,
            clamp(labelX, 2, w - ctx.measureText(label).width - 3),
            Math.max(14, h - 5),
          );
        } else {
          ctx.fillStyle = '#ef8984';
          ctx.fillText(
            'X',
            clamp(labelX, 2, w - 10),
            Math.max(14, h - 5),
          );
        }
      }
    }
    filmHit(track, time, y) {
      const dt = this.span / this.w;
      const x = (time - this.start) / dt;
      const h = track.canvas.clientHeight;
      if (finite(y) && (y < 0 || y >= h)) return false;
      const hits = track.filmHits || [];
      for (let i = hits.length - 1; i >= 0; --i) {
        const hit = hits[i];
        if (x >= hit.x && x < hit.end) return { ...hit.item, time: hit.time };
      }
      return false;
    }
    closeFrame(streamId) {
      this.frameWindows.delete(streamId);
    }
    async openMedia(st, mode, frameTime) {
      if (st && this.options.blockLayout && this.options.onBlockAction) {
        const src = this.details.get(st.id)?.image?.src;
        if (safeImage(src)) {
          this.frameWindows.add(st.id);
          this.options.onBlockAction({type:'openFrame', streamId:st.id, src});
        }
        return;
      }
      if (!st) return;
      try {
        const time = frameTime ?? this.marker ?? this.start;
        if (this.options.hostEvents || this.options.onAction) {
          if (mode === 'video') this.floatStreams.add(st.id);
          this.post('openMedia', { streamId: st.id, time, mode, title: st.label });
          return;
        }
        const result = await this.call('media', { streamId: st.id, time, action: 'image' });
        if (!safeImage(result?.src)) return;
        const box = element('dialog', 'sv-image-dialog'),
          img = element('img');
        img.src = result.src;
        img.alt = st.label;
        box.append(
          img,
          iconButton('close', 'Close preview', () => box.close()),
        );
        this.root.append(box);
        box.onclose = () => box.remove();
        box.showModal();
      } catch (e) {
        this.setStatus(e.message);
      }
    }
    stopMedia() {
      this.audio?.dispose();
      this.audio = null;
    }
    resetPlayback() {
      this.mediaCommand = null;
      this.playingMedia = null;
      this.player = null;
      this.markerLookup = null;
      this.markerRevision = (this.markerRevision || 0) + 1;
      this.stopMedia();
    }
    mediaRange(st) {
      if (finite(st.start) && finite(st.end)) return { start: st.start, end: st.end };
      return this.call('fit', { streamIds: [st.id] });
    }
    async togglePlayback(st, desired, time) {
      const active = this.playingMedia;
      const sameStream = active?.stream.id === st.id;
      const stopAtTime = desired === 'stop';
      const pause = desired === 'pause' || stopAtTime || (!desired && sameStream);
      const seek = desired === 'seek';
      if ((seek || pause) && !sameStream) return;

      const command = { marker: seek || stopAtTime ? time : undefined };
      if (pause && !stopAtTime && this.mediaCommand) command.marker = this.mediaCommand.marker ?? this.marker;
      this.mediaCommand = command;
      this.stopMedia();
      let state, output;
      try {
        if (pause) {
          this.playingMedia = null;
          state = finite(command.marker)
            ? await this.call('seek', { time: command.marker, playing: false })
            : await this.call('pause');
        } else {
          const media = seek ? active : { stream: st, started: false };
          this.playingMedia = media;
          media.range ??= this.mediaRange(st);
          const pos = time ?? this.marker ?? this.start;
          // Resume Web Audio in the user gesture, even if the owner must first look up the range.
          const { start, end } = media.range || {};
          if (st.kind === 'audio' && (!finite(start) || !finite(end) ||
              (start < end && (!seek || (pos >= start && pos < end))))) {
            output = new AudioOutput(this, st.id);
            this.audio = output;
          }
          const [range] = await Promise.all([media.range, output?.ready]);
          if (this.mediaCommand !== command) return;
          if (!range && st.kind !== 'audio') throw new Error('No media in the playback range.');
          media.range = range;
          const playable = range && range.start < range.end;
          const outside = !playable || pos < range.start || pos >= range.end;
          const target = !seek && outside && playable ? range.start : pos;
          let emptyAudio = st.kind === 'audio' && !playable;
          if (output && playable && target >= range.start && target < range.end)
            emptyAudio = !(await output.prepare(target, range.end));
          if (this.mediaCommand !== command) return;
          if (emptyAudio || (seek && outside && !media.started)) {
            command.marker = target;
            this.stopMedia();
            state = await this.call('seek', { time: target, playing: false });
          } else if (media.started) {
            state = await this.call('seek', { time: target, playing: true });
          } else {
            media.started = true;
            state = await this.call('play', { streamId: st.id, start: range.start, time: target, end: range.end });
          }
        }
      } catch (e) {
        if (this.mediaCommand !== command) return;
        this.playingMedia = null;
        this.stopMedia();
        this.setStatus(e.message);
        if (!pause) await this.call('pause').catch(() => {});
        state = { ...this.player, playing: false, time: this.marker ?? this.start };
      }
      if (this.mediaCommand !== command) return;
      this.mediaCommand = null;
      if (!state.playing && finite(command.marker)) state = { ...state, time: command.marker };
      this.playback(state);
      if (state.playing) output?.startOutput(state.time, state.rate);
    }
    playback(state) {
      // WebSocket and report-worker messages are ordered. The matching RPC result marks
      // the boundary after which ticks belong to the latest user command.
      if (this.mediaCommand || !state || !finite(state.time)) return;
      const output = this.audio;
      if (output?.exhausted && output.streamId === state.streamId) {
        // A clock using the earlier range can reach its end while the last node is still audible.
        if (!state.playing && state.time === output.end) {
          this.displayMarker(output.next, true);
          return;
        }
        if (state.playing && state.time > output.next) state = { ...state, time: output.next };
      }
      const prev = this.player;
      this.player = state;
      if (!state.playing) {
        this.playingMedia = null;
        this.stopMedia();
      } else if (this.playingMedia?.stream.id !== state.streamId) {
        const st = this.catalogue.streams.find((s) => s.id === state.streamId);
        if (st) this.playingMedia = { stream: st, started: true };
      }
      this.displayMarker(state.time, true);
      if (prev?.playing !== state.playing || prev?.streamId !== state.streamId) {
        for (const p of this.panels.values()) {
          const icon = p.play?.firstChild;
          if (icon)
            icon.className =
              'codicon codicon-' + (state.playing && state.streamId === p.st.id ? 'debug-pause' : 'play');
        }
      }
    }
    dispose() {
      if (this.disposed) return;
      super.dispose();
      this.clearViewportSendRetry();
      this.sessionEvents?.close();
      this.sessionId = null;
      this.timeSlotActions.clear();
      this.timeSlotHighlights.clear();
      this.detailJobs.clear();
      this.closeMenu();
      analysisViews.listeners.delete(this.refreshDefinitions);
      this.life++;
      this.clearFilmstrips();
      this.blocks.clear();
      this.ranges.clear();
      this.activeScopes.clear();
      this.waveformRowIds.clear();
      if (this.queryFrame !== undefined) cancelAnimationFrame(this.queryFrame);
      clearTimeout(this.reconnect);
      if (this.raf) cancelAnimationFrame(this.raf);
      this.windowResize.disconnect();
      this.themeObserver.disconnect();
      this.resetPlayback();
      this.socket?.close();
      for (const p of this.pending.values()) p.reject(new Error('Viewer closed'));
      this.pending.clear();
      this.retireRows();
      for (const id of this.renderers.keys()) this.retireRenderer(id);
      this.timeRuler.dispose();
      this.commandBar.dispose();
      this.statusBar.dispose();
      this.root.replaceChildren();
    }
  }
  const api = {
    GetApiVersion: ViewerObject.prototype.GetApiVersion,
    ViewerObject,
    registerRenderer,
    registerView: analysisViews.registerView,
    TimelineRenderer,
    mount: (root, options = {}) => new Viewer(root, options),
    Viewer,
    decodeBlock,
    projectedPoints,
    parseScale,
    timeText,
    blockTimeText,
    division,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') global.ViewerUI = api;
})(globalThis);
