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

'use strict';

const { latestPerSignal, isComparisonInput, comparisonInspection } = require('./comparison-inspection');
const { frameRaster, visibleCrop, previewDimensions } = require('./filmstrip');
const { blockAlign, pcmPayload, pcmPlayback } = require('./pcm');
const { catalogueForSelection } = require('./protocol');

function boundary(rows, time, inclusive) {
  let first = 0;
  let limit = rows.length;
  while (first < limit) {
    const mid = Math.floor((first + limit) / 2);
    if (rows[mid].time < time || (inclusive && rows[mid].time === time)) first = mid + 1;
    else limit = mid;
  }
  return first;
}

const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 0));
const unitSeconds = { ns: 1e9, us: 1e6, µs: 1e6, ms: 1000, s: 1 };

function selectedTree(nodes, signals, streams) {
  const result = [];
  for (const node of nodes) {
    if (Array.isArray(node.children)) {
      const children = selectedTree(node.children, signals, streams);
      if (children.length || streams.has(node.id)) result.push({ ...node, children });
    } else if (signals.has(node.signalId ?? node.id)) result.push(node);
  }
  return result;
}

function rangeRecord(start, end, what, req) {
  if (start >= req.end || (start === end ? start < req.start : end <= req.start)) return null;
  const x1 = Math.max(0, Math.floor((start - req.t0) / req.dt));
  const x2 = end === start ? x1 : Math.min(req.width, Math.ceil((end - req.t0) / req.dt));
  return { x1, x2, what };
}

async function sliceViewport(samples, req, abort) {
  const first = Math.max(0, boundary(samples, req.t0, false) - 1);
  const limit = boundary(samples, req.t0 + req.dt * req.width, false);
  const columns = new Map();
  for (let i = first; i < limit; i++) {
    if (i && i % 8192 === 0) {
      await nextTurn();
      abort?.throwIfAborted();
    }
    const sample = samples[i];
    const end = sample.end ?? (sample.kind === 'state' ? samples[i + 1]?.time ?? req.end : sample.time);
    const r = rangeRecord(sample.time, end, 0, req);
    if (r) columns.set(r.x1, {
      x: r.x1, x2: Math.max(r.x1 + 1, r.x2), text: String(sample.display ?? sample.value ?? ''),
    });
  }
  return { items: [...columns.values()] };
}

function timeSlotRanges(blocks, req) {
  if (req.includeTimeSlots === false) return [];
  const ranges = [], seen = new Set();
  // Block anchors are ordered and a block ends at or before the next anchor.
  const first = Math.max(0, boundary(blocks, req.start, false) - 1);
  for (let i = first; i < blocks.length && blocks[i].time < req.end; i++) {
    const { time, end } = blocks[i];
    const range = rangeRecord(time, end, 0x17, req);
    if (!range) continue;
    const key = range.x1 * (req.width + 1) + range.x2;
    if (!seen.has(key)) {
      seen.add(key);
      ranges.push(range);
    }
  }
  return ranges;
}

function timeSlotBlocks(stream, scope) {
  return stream?.timeSlotsByScope?.[scope.id] ?? (scope.blockTimeSlots ? stream?.blocks : undefined);
}

// Return original block times, including for slots narrower than a display pixel.
function findTimeSlot(blocks, { time, mode, start, end }) {
  if (!blocks?.length || !Number.isFinite(time)) return null;
  let block;
  const nextSlot = (index) => {
    const next = blocks[index];
    // With coincident anchors only the last block can extend past their start.
    return next && blocks[index + 1]?.time === next.time ? blocks[boundary(blocks, next.time, true) - 1] : next;
  };
  if (mode === 'next') block = nextSlot(boundary(blocks, time, true));
  else if (mode === 'previous') block = blocks[boundary(blocks, time, false) - 1];
  else if (mode === 'at') {
    const after = boundary(blocks, time, true);
    const left = blocks[after - 1];
    if (left && (left.time === time || time < left.end)) block = left;
    // The painted column can also contain a point or the edge of a short slot.
    else if (Number.isFinite(start) && Number.isFinite(end) && start <= time && time < end) {
      const leftEnd = left?.end ?? left?.time, right = nextSlot(after);
      if (left && (leftEnd > start || left.time >= start)) block = left;
      if (right && right.time < end && (!block || right.time - time < time - leftEnd)) block = right;
    }
  }
  return block ? { time: block.time, end: block.end ?? block.time } : null;
}

function fromBase64(src) {
  const data = atob(src.slice(src.indexOf(',') + 1));
  return Uint8Array.from(data, (char) => char.charCodeAt(0));
}

function dataURL(bytes, mime) {
  const blob = new Blob([bytes], { type: mime });
  // FileReaderSync is worker-only and avoids intermediate JS arrays for large media.
  if (typeof FileReaderSync !== 'undefined') return new FileReaderSync().readAsDataURL(blob);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 16384)
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  return 'data:' + mime + ';base64,' + btoa(chunks.join(''));
}

async function imageRegion(frame, height, fullWidth, left, width) {
  if (height === frame.height && fullWidth === frame.width && width === fullWidth && left === 0)
    return frame.src;
  const bitmap = await createImageBitmap(new Blob([fromBase64(frame.src)], { type: 'image/png' }));
  try {
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d').drawImage(bitmap, -left, 0, fullWidth, height);
    const png = await canvas.convertToBlob({ type: 'image/png' });
    return dataURL(new Uint8Array(await png.arrayBuffer()), 'image/png');
  } finally {
    bitmap.close();
  }
}

class RecordingSnapshot {
  constructor(capture) {
    if (!capture?.catalogue || !Array.isArray(capture.streams))
      throw new Error('Invalid embedded recording.');
    this.capture = capture;
    this.streams = new Map(capture.streams.map((stream) => [stream.id, stream]));
    this.fields = new Map();
    this.rasterCache = new WeakMap();
    this.frames = new Map();
    this.tags = capture.tags || [];
    for (const stream of capture.streams) {
      for (const field of stream.signals || []) this.fields.set(field.id, field);
      if (stream.kind === 'image')
        this.frames.set(
          stream.id,
          stream.blocks.flatMap((b) => b.frames || (b.image ? [{ ...b.image, time: b.time }] : [])),
        );
    }
    const included = (id) => id === '$tags' || this.streams.has(id);
    const cat = capture.catalogue;
    const signals = cat.signals.filter((signal) => included(signal.streamId)).map((s) =>
      !s.analysis && s.graphType === 1 ? { ...s, analysis: {kind: 'scalar'} } : s);
    this.catalogue = {
      ...cat,
      range: { start: capture.start, end: capture.end },
      streams: (cat.streams || []).filter((stream) => included(stream.id)).map((stream) => {
        if (!stream.audio) return stream;
        const blocks = this.streams.get(stream.id)?.blocks ?? [];
        const first = blocks[0], last = blocks.at(-1);
        return { ...stream,
          start: stream.start ?? first?.audio?.start ?? first?.time,
          end: stream.end ?? last?.audio?.end ?? last?.end ?? last?.time,
          blockCount: stream.blockCount ?? blocks.length,
        };
      }),
      rangeScopes: (cat.rangeScopes || []).map(scope =>
        this.streams.get(scope.streamId)?.timeSlotsByScope?.[scope.id] ? { ...scope, blockTimeSlots: true } : scope),
      signals,
      tree: selectedTree(cat.tree || [], new Set(signals.map((s) => s.id)), this.streams),
      capabilities: [
        'cursor',
        'transition',
        ...((cat.rangeScopes || []).some(scope => scope.blockTimeSlots ||
          this.streams.get(scope.streamId)?.timeSlotsByScope?.[scope.id]) ? ['timeSlot'] : []),
        'fit',
        'navigate',
        'inspect',
        'statistics',
        'media',
        'saveSelection',
        'exportCsv',
        'exportCapture',
      ],
    };
    this.signals = new Map(this.catalogue.signals.map((sig) => [sig.id, sig]));
    this.comparisonInputs = new Map();
    const modes = new Map(this.catalogue.streams.map((s) => [s.id, s.inspectionMode]));
    for (const stream of capture.streams) {
      const mode = stream.inspectionMode ?? modes.get(stream.id);
      if (mode != null && mode !== latestPerSignal) continue;
      const inputs = (stream.signals || []).map((field) => ({ ...this.signals.get(field.id), ...field }))
        .filter(field => !field.infoOnly);
      if (mode === latestPerSignal || (inputs.length && inputs.every(isComparisonInput)))
        this.comparisonInputs.set(stream.id, inputs);
    }
    this.unitsPerSecond = unitSeconds[this.catalogue.unit] || 1e9;
  }

  streamIds(params = {}) {
    return new Set(params.streamIds || this.catalogue.streams.filter((s) => !s.hidden).map((s) => s.id));
  }

  visibleTags(ids) {
    return this.tags.filter((tag) => !tag.streamId || ids.has(tag.streamId));
  }

  includeTrailingPoint(bounds, ids) {
    const { start, end } = bounds;
    if (!Number.isFinite(start) || !Number.isFinite(end)) return bounds;
    const pointTag = this.tags.some(tag =>
      tag.time === end && (tag.end ?? tag.time) === end && (!tag.streamId || ids.has(tag.streamId)));
    const pointSlot = this.catalogue.rangeScopes.some(scope => {
      if (!ids.has(scope.streamId)) return false;
      const slot = timeSlotBlocks(this.streams.get(scope.streamId), scope)?.at(-1);
      return slot?.time === end && slot.end === end;
    });
    if (!pointTag && !pointSlot) return bounds;
    // Keep a terminal point inside the half-open viewport after raster rounding.
    const paddedEnd = end + Math.max(1, Math.abs(start), Math.abs(end)) * Number.EPSILON * 32;
    return Number.isFinite(paddedEnd) ? { start, end: paddedEnd } : bounds;
  }

  readAnalysisSamples({ signalId, start, end, limit, last }) {
    const sig = this.signals.get(signalId);
    const video = sig?.analysis?.kind === 'luma';
    const rows = (video ? this.frames.get(sig.streamId) : this.fields.get(signalId)?.samples) || [];
    const lo = boundary(rows, start, false), hi = boundary(rows, end, false);
    const part = last ? rows.slice(Math.max(lo, hi - limit), hi) : rows.slice(lo, Math.min(hi, lo + limit));
    return video ? part.map((r) => ({ time: r.time, value: r.luma })).filter((r) => Number.isFinite(r.value)) : part;
  }
  async viewport(trace, req, context) {
    const abort = context?.signal || context;
    if (trace.graphType === 3) return sliceViewport(this.fields.get(trace.signalId)?.samples || [], req, abort);
    if (trace.graphType === 2) {
      const items = [];
      for (const tag of this.visibleTags(this.streamIds())) {
        const record = rangeRecord(tag.time, tag.end ?? tag.time, 0x10, req);
        if (record) items.push({ ...tag, x: record.x1, x2: record.x2 });
      }
      return { items };
    }
    if (trace.graphType === 4) return this.filmstrip(trace, req, abort);
    let bySignal = this.rasterCache.get(req);
    if (!bySignal) {
      bySignal = new Map();
      this.rasterCache.set(req, bySignal);
    }
    const raster = (id) => {
      if (!bySignal.has(id)) bySignal.set(id, this.xyRaster(id, req, abort));
      return bySignal.get(id);
    };
    const result = await raster(trace.signalId);
    const streamId = this.signals.get(trace.signalId)?.streamId;
    if (
      trace.scale?.mode === 'auto' &&
      (this.streams.get(streamId)?.sharedYScale ||
        this.catalogue.streams.find((s) => s.id === streamId)?.sharedYScale)
    ) {
      const overlays = (req.traces || [trace]).filter(
        (t) => t.graphType === trace.graphType && this.signals.get(t.signalId)?.streamId === streamId,
      );
      let yMin = Infinity,
        yMax = -Infinity;
      for (const other of overlays)
        for (const p of (await raster(other.signalId)).points) {
          yMin = Math.min(yMin, p.min, p.next);
          yMax = Math.max(yMax, p.max, p.next);
        }
      if (result.points.length && Number.isFinite(yMin)) return { ...result, yMin, yMax };
    }
    return result;
  }

  async xyRaster(signalId, req, abort) {
    const values = this.fields.get(signalId)?.samples || [];
    const points = [];
    let i = boundary(values, req.t0, false);
    if (i && i < values.length) {
      const { value } = values[i - 1];
      const previous = values[i - 1];
      points.push({
        x: -1,
        min: value,
        max: value,
        next: value,
        cycles: previous.cycles,
        overflow: previous.overflow,
      });
    }
    const end = req.t0 + req.width * req.dt;
    for (; i < values.length && values[i].time < end; i++) {
      if (!(i % 8192)) {
        await nextTurn();
        abort?.throwIfAborted();
      }
      const { time, value, overflow, cycles } = values[i];
      const x = Math.min(req.width - 1, Math.floor((time - req.t0) / req.dt));
      let p = points[points.length - 1];
      if (p?.x === x) {
        p.min = Math.min(p.min, value);
        p.max = Math.max(p.max, value);
        p.next = value;
      } else {
        p = { x, min: value, max: value, next: value };
        points.push(p);
      }
      if (overflow) p.overflow = true;
      p.cycles = cycles;
    }
    return { points, continuesRight: points.length > 0 && i < values.length };
  }

  ranges(scopeId, req) {
    const scope = this.catalogue.rangeScopes?.find((e) => e.id === scopeId);
    if (!scope) throw Object.assign(new Error('Unknown range scope.'), { code: 'unknownTarget' });
    if (scope.streamId === '$tags') {
      return this.visibleTags(this.streamIds())
        .filter((t) => t.end > t.time)
        .map((t) => rangeRecord(t.time, t.end, 0x10, req))
        .filter(Boolean);
    }
    const stream = this.streams.get(scope.streamId);
    const quality = (stream?.quality || [])
      .filter((r) => r.rangeScopeId == null || r.rangeScopeId === scopeId)
      .map((r) => rangeRecord(r.time, r.end, r.what, req))
      .filter(Boolean);
    const slots = timeSlotBlocks(stream, scope);
    return slots ? timeSlotRanges(slots, req).concat(quality) : quality;
  }

  fit(params) {
    const ids = this.streamIds(params);
    const spans = this.catalogue.streams
      .filter((s) => {
        if (!ids.has(s.id)) return false;
        if (!s.audio) return s.blockCount;
        return Number.isFinite(s.start) && Number.isFinite(s.end) && (s.blockCount > 0 || s.end > s.start);
      })
      .map((s) => [s.start, s.end]);
    for (const tag of this.visibleTags(ids)) spans.push([tag.time, tag.end ?? tag.time]);
    let start = Infinity,
      end = -Infinity;
    for (const [lo, hi] of spans) {
      start = Math.min(start, lo);
      end = Math.max(end, hi);
    }
    return Number.isFinite(start) && Number.isFinite(end) ? { start, end } : null;
  }

  cursor({ signalId, time }) {
    const f = this.fields.get(signalId);
    if (!f) return null;
    const sample = f.samples[boundary(f.samples, time, true) - 1];
    return sample ? { ...sample, display: sample.display ?? sample.value, unit: f.unit } : null;
  }

  transition({ signalId, time, mode }) {
    const samples = this.fields.get(signalId)?.samples || [];
    if (!samples.length) return null;
    const start = boundary(samples, time, false);
    const isTransition = (i) =>
      i === 0 ||
      samples[i].kind === 'event' ||
      (samples[i].kind === 'state'
        ? samples[i].display !== samples[i - 1].display
        : samples[i].value !== samples[i - 1].value);
    if (mode === 'snap') {
      for (let i = start; i < samples.length && samples[i].time === time; i++)
        if (isTransition(i)) return { time };
    }
    let left = start - 1;
    while (left >= 0 && !isTransition(left)) left--;
    if (mode === 'prev' || mode === 'previous') return left >= 0 ? { time: samples[left].time } : null;
    let right = boundary(samples, time, true);
    while (right < samples.length && !isTransition(right)) right++;
    if (mode === 'next') return right < samples.length ? { time: samples[right].time } : null;
    if (left >= 0 && (right === samples.length || time - samples[left].time <= samples[right].time - time))
      return { time: samples[left].time };
    return right < samples.length ? { time: samples[right].time } : null;
  }

  timeSlot(params) {
    const scope = this.catalogue.rangeScopes.find(scope => scope.id === params.scopeId);
    return scope ? findTimeSlot(timeSlotBlocks(this.streams.get(scope.streamId), scope), params) : null;
  }

  navigate(params) {
    const next = (params.mode || params.direction) === 'next';
    let result = null;
    for (const id of this.streamIds(params)) {
      const blocks = this.streams.get(id)?.blocks || [];
      const index = next ? boundary(blocks, params.time, true) : boundary(blocks, params.time, false) - 1;
      if (blocks[index]) {
        const t = blocks[index].time;
        result = result === null ? t : next ? Math.min(result, t) : Math.max(result, t);
      }
    }
    return result === null ? null : { time: result };
  }

  imageAt(id, time) {
    const frames = this.frames.get(id) || [];
    return frames[boundary(frames, time, true) - 1] || null;
  }

  inspect({ streamId, time, includeImage = true, previewSize }) {
    const stream = this.streams.get(streamId);
    const inputs = this.comparisonInputs.get(streamId);
    if (inputs) {
      const readings = inputs.map((field) => {
        const rows = field.inspectionSamples ?? field.samples;
        const row = rows[boundary(rows, time, true) - 1];
        const sample = row && {
          ...row,
          comparisonSignalId: field.id,
          sourceId: field.sourceId,
          sourceStreamId: field.sourceStreamId,
          sourceSignalId: field.sourceSignalId,
          sourceAnchor: field.sourceAnchor,
          sourceTime: row.sourceTime ?? row.time + field.sourceAnchor,
          unit: row.unit ?? field.unit,
        };
        return [field.fieldName, sample];
      });
      return comparisonInspection(streamId, readings);
    }
    const blocks = stream?.blocks || [];
    const block = blocks[boundary(blocks, time, true) - 1];
    if (!block) return null;
    const { time: blockTime, end, size, timeslot, header, records } = block;
    const result = {
      streamId,
      time: blockTime,
      end,
      size,
      timeslot,
      header: header || {},
      records: records || [],
      blockCount: blocks.length,
    };
    if (!includeImage) return result;
    const image = size === 0 ? null : this.imageAt(streamId, time);
    if (!image || !previewSize) return { ...result, image };
    const preview = previewDimensions(image, previewSize);
    if (preview.width === image.width && preview.height === image.height) return { ...result, image };
    return imageRegion(image, preview.height, preview.width, 0, preview.width).then((src) => ({
      ...result,
      image: { ...preview, time: image.time, src },
    }));
  }

  async filmstrip(trace, req, abort) {
    const id = this.signals.get(trace.signalId)?.streamId;
    const frames = this.frames.get(id) || [];
    const start = Math.max(0, boundary(frames, req.t0, false) - 1);
    const end = boundary(frames, req.t0 + req.dt * req.width, false);
    const columns = new Map();
    for (let i = start; i < end; i++) columns.set(Math.floor((frames[i].time - req.t0) / req.dt), frames[i]);
    const visible = [...columns];
    const items = [];
    for (let i = 0; i < visible.length; i++) {
      abort.throwIfAborted();
      const [x, frame] = visible[i];
      const raster = frameRaster(frame, trace);
      const crop = visibleCrop(raster, x, visible[i + 1]?.[0] ?? Infinity, req.width);
      if (!crop) continue;
      const src = await imageRegion(frame, raster.bitmapHeight, raster.bitmapWidth, crop.left, crop.width);
      items.push({ ...crop.item, time: frame.time, src });
    }
    return { items };
  }

  media({ streamId, time, end = Infinity, action }) {
    if (action === 'image') return this.imageAt(streamId, time);
    const stream = this.streams.get(streamId);
    if (!stream) throw Object.assign(new Error('Unknown stream ' + streamId), { code: 'unknownTarget' });
    const desc = this.catalogue.streams.find((s) => s.id === streamId);
    if (action !== 'audio' || !desc?.audio)
      throw Object.assign(new Error('Unsupported media operation'), { code: 'unsupportedFormat' });
    const align = blockAlign(desc.audio);
    if (!Number.isFinite(desc.start) || !Number.isFinite(desc.end)) return null;
    const start = Math.max(time, desc.start);
    end = Math.min(end, desc.end);
    if (end <= start) return null;
    const { unitsPerSecond } = this;
    function* audioBlocks() {
      for (const block of stream.blocks ?? []) {
        const a = block.audio;
        const from = a?.start ?? block.time, to = a?.end ?? block.end;
        if (to <= start || from >= end || to === from || (!a && block.size === 0)) continue;
        try {
          if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || !a?.src)
            throw Error('Missing or invalid recorded audio block.');
          const period = a.framePeriod ?? unitsPerSecond / desc.audio.sampleRate;
          if (!Number.isFinite(period) || period <= 0) throw Error('Invalid recorded frame period.');
          const bytes = pcmPayload(fromBase64(a.src), desc.audio);
          const count = bytes.length / align, duration = count * period;
          const rounding = Number.EPSILON * Math.max(Math.abs(from), Math.abs(to), duration) * 4;
          if (to - from - duration > rounding) throw Error('Recorded WAV does not cover its audio interval.');
          // Older captures stored a resampled WAV and omitted the raw frame period.
          if (a.framePeriod != null && block.size != null && block.size !== bytes.length)
            throw Error('Recorded PCM size differs from the block size.');
          yield { start: from, end: to, period, count,
            read: (first, count) => bytes.subarray(first * align, (first + count) * align) };
        } catch (cause) {
          throw Object.assign(new Error(streamId + ': ' + cause.message, { cause }),
            { code: cause.code === 'unsupportedFormat' ? 'unsupportedFormat' : 'readFailed' });
        }
      }
    }
    const wave = pcmPlayback(desc.audio, start, end, unitsPerSecond, audioBlocks());
    return { src: dataURL(wave, 'audio/wav'), start, end };
  }

  statistics({ signalId, start = -Infinity, end = Infinity }) {
    const rows = this.fields.get(signalId)?.samples || [];
    let min = Infinity,
      max = -Infinity,
      total = 0,
      count = 0;
    for (let i = boundary(rows, start, false); i < rows.length && rows[i].time < end; i++) {
      const v = rows[i].value;
      min = Math.min(min, v);
      max = Math.max(max, v);
      total += v;
      count++;
    }
    return count ? { count, min, max, mean: total / count } : null;
  }

  saveSelection({ streamId, fieldName, visible }) {
    const stream = this.catalogue.streams.find((s) => s.id === streamId);
    if (!stream) return { persisted: false };
    if (fieldName == null) stream.hidden = !visible;
    else {
      const signal = this.catalogue.signals.find((s) => s.streamId === streamId && s.fieldName === fieldName);
      if (signal) signal.hidden = !visible;
    }
    return { persisted: false };
  }

  exportCapture({ streamIds, signalIds } = {}) {
    if (!streamIds && !signalIds) return this.capture;
    const ids = streamIds ? new Set(streamIds) : new Set(this.streams.keys());
    const fields = signalIds && new Set(signalIds);
    if (fields) {
      for (const signal of catalogueForSelection(this.catalogue, fields).signals)
        if (signal.infoOnly) fields.add(signal.id);
    }
    const streams = this.capture.streams
      .filter((s) => ids.has(s.id))
      .map((s) => ({ ...s, signals: (s.signals || []).filter((f) => !fields || fields.has(f.id)) }));
    const signals = this.catalogue.signals.filter(
      (s) => s.streamId === '$tags' || (ids.has(s.streamId) && (!fields || fields.has(s.id))),
    );
    const catalogue = {
      ...this.catalogue,
      streams: this.catalogue.streams.filter((s) => ids.has(s.id)),
      signals,
      tree: selectedTree(this.catalogue.tree, new Set(signals.map((s) => s.id)), ids),
    };
    const bounds = this.fit({ streamIds: [...ids] });
    return {
      ...this.capture,
      streams,
      catalogue,
      tags: this.visibleTags(ids),
      ...(this.capture.untimedRecords && {
        untimedRecords: this.capture.untimedRecords.filter((r) => !fields && ids.has(r.streamId)),
      }),
      start: bounds?.start ?? 0,
      end: bounds?.end ?? 0,
    };
  }

  async exportCsv({ signalIds, start = -Infinity, end = Infinity, separator = ',' }, ctx = {}) {
    const ids = [...(signalIds || this.fields.keys())].filter(id => !this.signals.get(id)?.infoOnly);
    const hasTimeslots = ids.some(id => this.fields.get(id)?.samples?.some(sample => sample.timeslot != null));
    const header = ['Wall clock (' + this.catalogue.unit + ')', 'Signal', 'Value'];
    if (hasTimeslots) header.push('Timeslot');
    const rows = [header.join(separator)];
    for (const id of ids) {
      const samples = this.fields.get(id)?.samples || [];
      for (let i = boundary(samples, start, false); i < samples.length && samples[i].time < end; i++) {
        if (i % 8192 === 0) {
          await nextTurn();
          ctx.signal?.throwIfAborted();
        }
        const sample = samples[i];
        const fields = [sample.time, '"' + id.replaceAll('"', '""') + '"', sample.value];
        if (hasTimeslots) fields.push(sample.timeslot);
        rows.push(fields.join(separator));
      }
    }
    return rows.join('\n') + '\n';
  }
}

module.exports = { RecordingSnapshot, boundary, rangeRecord, sliceViewport, timeSlotBlocks, timeSlotRanges, findTimeSlot };
