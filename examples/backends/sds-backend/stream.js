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

const fs = require('node:fs');
const { parse } = require('yaml');
const { layout, decoded } = require('./layout');
const { renderImage, wav } = require('./media');
const { pcmPlayback } = require('../viewer-backend/pcm');
const { frameRaster, visibleCrop, previewDimensions } = require('../viewer-backend/filmstrip');

const turn = () => new Promise((resolve) => setImmediate(resolve));
function bound(length, predicate) {
  let lo = 0,
    hi = length;
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (predicate(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}
const pcmGroupFrames = 32;

// Keep decoded PCM near the viewport. Each complete 32-sample group has exact
// extrema for zoomed-out rasters. Samples at pixel boundaries remain available.
class PcmWaveformCache {
  constructor(recordBytes) {
    this.pages = new Map();
    this.bytes = 0;
    this.framesPerPage = Math.min(1024, Math.max(1, Math.floor(65536 / recordBytes)));
  }
  page(stream, block, field, first) {
    const { recordBytes, audio } = stream.layout;
    const at = block.at + first * recordBytes;
    const key = at + field.channel * (audio.bitDepth / 8);
    let page = this.pages.get(key);
    if (page) return page;
    const count = Math.min(this.framesPerPage, block.count - first);
    const data = stream.readBytes(at, count * recordBytes);
    const values = new Int32Array(count);
    const groups = Math.floor(count / pcmGroupFrames);
    const min = new Int32Array(groups), max = new Int32Array(groups);
    let low, high;
    for (let i = 0; i < count; i++) {
      const value = values[i] = decoded(stream.layout, field, data, i * recordBytes);
      if (i % pcmGroupFrames === 0) low = high = value;
      else { low = Math.min(low, value); high = Math.max(high, value); }
      if ((i + 1) % pcmGroupFrames === 0) {
        const group = Math.floor(i / pcmGroupFrames);
        min[group] = low;
        max[group] = high;
      }
    }
    page = { values, min, max, bytes: values.byteLength + min.byteLength + max.byteLength };
    while (this.pages.size >= 4096 || this.bytes + page.bytes > 4 * 1024 * 1024) {
      const oldest = this.pages.keys().next().value;
      this.bytes -= this.pages.get(oldest).bytes;
      this.pages.delete(oldest);
    }
    this.pages.set(key, page);
    this.bytes += page.bytes;
    return page;
  }
}

class SdsStream {
  constructor(descriptor) {
    this.descriptor = descriptor;
    this.id = descriptor.name;
    if (!descriptor.metadata) throw Error('Missing or ambiguous metadata for ' + this.id);
    if (!descriptor.recording) throw Error('Recording is missing for ' + this.id);
    this.metadata = fs.readFileSync(descriptor.metadata, 'utf8');
    this.layout = layout(parse(this.metadata), descriptor.view);
    this.fd = fs.openSync(descriptor.recording, 'r');
    this.blocks = [];
    this.uncertain = [];
    this.lastSampleTimes = new WeakMap();
    if (this.layout.kind === 'audio') this.pcmWaveform = new PcmWaveformCache(this.layout.recordBytes);
  }
  readBytes(at, length) {
    const bytes = Buffer.allocUnsafe(length);
    try {
      for (let done = 0; done < length; ) {
        const n = fs.readSync(this.fd, bytes, done, length - done, at + done);
        if (!n) throw Error('Recording changed or is truncated at byte ' + (at + done));
        done += n;
      }
    } catch (cause) {
      throw Object.assign(new Error(this.id + ': ' + cause.message, { cause }), { code: 'readFailed' });
    }
    return bytes;
  }
  readHeader(at, fileSize) {
    if (fileSize - at < 8) throw Error('Truncated block header at byte ' + at);
    const h = this.readBytes(at, 8),
      tick = h.readUInt32LE(0),
      size = h.readUInt32LE(4);
    const { headerBytes, recordBytes } = this.layout;
    if (
      size > fileSize - at - 8 ||
      (size !== 0 && (size < headerBytes || (size - headerBytes) % recordBytes))
    )
      throw Error('Invalid block size at byte ' + at);
    return { tick, size };
  }
  prepareIndex() {
    const stat = fs.fstatSync(this.fd);
    if (!stat.isFile()) throw Error('Expected an SDS recording file.');
    this.fileSize = stat.size;
    return stat.size ? this.readHeader(0, stat.size).tick : null;
  }
  async index(signal) {
    const { headerBytes, recordBytes } = this.layout;
    let epoch = 0,
      prev,
      unreliable = false;
    for (let at = 0; at < this.fileSize; ) {
      const { tick, size } = this.readHeader(at, this.fileSize);
      if (prev !== undefined && tick < prev) {
        if (prev - tick > 0x80000000) epoch += 0x100000000;
        else {
          epoch += prev - tick;
          unreliable = true;
        }
      }
      this.blocks.push({
        tick,
        rawTime: epoch + tick,
        size,
        at: at + 8,
        count: size ? (size - headerBytes) / recordBytes : 0,
        unreliable,
      });
      at += 8 + size;
      prev = tick;
      if (this.blocks.length % 1024 === 0) {
        await turn();
        signal?.throwIfAborted();
      }
    }
  }
  align(startOffset) {
    const { sampleRate, tickRate, kind } = this.layout,
      first = this.blocks[0]?.rawTime || 0;
    for (const b of this.blocks) b.time = startOffset + ((b.rawTime - first) * 1e9) / tickRate;
    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i],
        next = this.blocks[i + 1]?.time ?? Infinity;
      b.period = sampleRate && b.count ? Math.min(1e9 / sampleRate, (next - b.time) / b.count) : 0;
      b.end = b.time + b.count * b.period;
      if (b.count && b.end === b.time && kind === 'image' && Number.isFinite(next)) b.end = next;
      if (b.unreliable) this.uncertain.push([b.time, Math.max(b.time, b.end)]);
    }
    this.start = this.blocks[0]?.time ?? 0;
    this.end = this.blocks.at(-1)?.end ?? this.start;
  }
  close() {
    this.pcmWaveform = undefined;
    if (this.fd != null) {
      fs.closeSync(this.fd);
      this.fd = null;
    }
  }
  blockAt(time) {
    return bound(this.blocks.length, (i) => this.blocks[i].time > time) - 1;
  }
  sampleBounds(b, field, start, afterEnd) {
    if (field.section === 'header') return b.size && b.time >= start && !afterEnd(b.time) ? [0, 1] : [0, 0];
    return [
      bound(b.count, (i) => b.time + i * b.period >= start),
      bound(b.count, (i) => afterEnd(b.time + i * b.period)),
    ];
  }
  *batches(field, start, end, { reverse = false, includeRaw = false, includeEnd = false, includeTimeslot = false } = {}) {
    const blocks = this.blocks;
    if (!blocks.length || end < start || (end === start && !includeEnd)) return;
    const afterEnd = includeEnd ? (time) => time > end : (time) => time >= end;
    // Include all blocks at a tied anchor. Earlier blocks have at most one interval intersecting start.
    const from = Math.max(0, bound(blocks.length, (i) => blocks[i].time >= start) - 1);
    const stop = bound(blocks.length, (i) => afterEnd(blocks[i].time));
    const step = field.section === 'header' ? this.layout.headerBytes : this.layout.recordBytes;
    const chunk = Math.max(1, Math.floor(65536 / step));
    for (let k = reverse ? stop - 1 : from; reverse ? k >= from : k < stop; reverse ? k-- : k++) {
      const b = blocks[k],
        [lo, hi] = this.sampleBounds(b, field, start, afterEnd);
      for (let n = reverse ? hi : lo; reverse ? n > lo : n < hi; ) {
        const first = reverse ? Math.max(lo, n - chunk) : n,
          count = reverse ? n - first : Math.min(hi - n, chunk);
        const sectionOffset = field.section === 'header' ? 0 : this.layout.headerBytes;
        const bytes = this.readBytes(b.at + sectionOffset + first * step, count * step);
        const points = [];
        for (let l = reverse ? count - 1 : 0; reverse ? l >= 0 : l < count; reverse ? l-- : l++) {
          const value = decoded(this.layout, field, bytes, l * step);
          if (value !== null && Number.isFinite(value)) {
            const point = { time: b.time + (field.section === 'header' ? 0 : (first + l) * b.period), value };
            if (includeTimeslot) point.timeslot = b.tick;
            if (includeRaw && this.layout.kind === 'values') {
              const raw = decoded(this.layout, field, bytes, l * step, 'raw');
              if (raw !== value) point.rawValue = raw;
            }
            points.push(point);
          }
        }
        yield points;
        n = reverse ? first : first + count;
      }
    }
  }
  before(field, time, inclusive) {
    for (let k = this.blockAt(time); k >= 0; k--) {
      const b = this.blocks[k];
      const header = field.section === 'header',
        count = header ? Number(b.size > 0) : b.count,
        step = header ? this.layout.headerBytes : this.layout.recordBytes;
      const when = (i) => b.time + (header ? 0 : i * b.period);
      const index = bound(count, (i) => (inclusive ? when(i) > time : when(i) >= time)) - 1;
      if (index < 0) continue;
      for (let i = index; i >= 0; i--) {
        const bytes = this.readBytes(b.at + (header ? 0 : this.layout.headerBytes) + i * step, step);
        const value = decoded(this.layout, field, bytes, 0);
        if (value !== null && Number.isFinite(value))
          return {
            time: when(i),
            timeslot: b.tick,
            value,
            display: decoded(this.layout, field, bytes, 0, true),
            rawValue: decoded(this.layout, field, bytes, 0, 'raw'),
            unit: field.unit,
          };
      }
    }
    return null;
  }
  async reducePcm(field, r, end, add, signal) {
    const blocks = this.blocks, start = r.t0;
    const cache = this.pcmWaveform;
    const from = Math.max(0, bound(blocks.length, i => blocks[i].time >= start) - 1);
    const stop = bound(blocks.length, i => blocks[i].time >= end);
    let work = 0;
    for (let k = from; k < stop; k++) {
      const block = blocks[k];
      const [lo, hi] = this.sampleBounds(block, field, start, time => time >= end);
      const column = i => Math.max(0, Math.min(r.width - 1, Math.floor((block.time + i * block.period - start) / r.dt)));
      for (let i = lo; i < hi;) {
        const first = Math.floor(i / cache.framesPerPage) * cache.framesPerPage;
        const { values, min, max } = cache.page(this, block, field, first);
        const limit = Math.min(hi, first + values.length);
        work += limit - i;
        while (i < limit) {
          const local = i - first, x = column(i);
          const next = i + pcmGroupFrames;
          if (local % pcmGroupFrames === 0 && next <= limit && column(next - 1) === x) {
            const group = local / pcmGroupFrames;
            add(x, values[local + pcmGroupFrames - 1], min[group], max[group]);
            i = next;
          } else {
            add(x, values[local]);
            i++;
          }
        }
        if (work >= 8192) {
          await turn();
          signal?.throwIfAborted();
          work = 0;
        }
      }
    }
  }
  async viewport(field, r, signal) {
    if (!this.lastSampleTimes.has(field)) {
      let last = -Infinity;
      for (const batch of this.batches(field, -Infinity, Infinity, { reverse: true })) {
        if (batch.length) {
          last = batch[0].time;
          break;
        }
        await turn();
        signal?.throwIfAborted();
      }
      this.lastSampleTimes.set(field, last);
    }
    const lastTime = this.lastSampleTimes.get(field);
    if (lastTime < r.t0) return { points: [], yMin: 0, yMax: 0, continuesRight: false };
    const rasterEnd = r.t0 + r.dt * r.width;
    const buckets = new Map();
    const add = (x, value, min = value, max = value) => {
      const p = buckets.get(x);
      if (p) {
        p.min = Math.min(p.min, min);
        p.max = Math.max(p.max, max);
        p.next = value;
      } else buckets.set(x, { x, min, max, next: value });
    };
    const carry = this.before(field, r.t0, false);
    if (carry) add(-1, carry.value);
    if (this.pcmWaveform) {
      await this.reducePcm(field, r, rasterEnd, add, signal);
    } else {
      let n = 0;
      for (const batch of this.batches(field, r.t0, rasterEnd)) {
        for (const p of batch)
          add(Math.max(0, Math.min(r.width - 1, Math.floor((p.time - r.t0) / r.dt))), p.value);
        if ((n += Math.max(1, batch.length)) >= 8192) {
          await turn();
          signal?.throwIfAborted();
          n = 0;
        }
      }
    }
    const points = [...buckets.values()];
    let yMin = Infinity,
      yMax = -Infinity;
    for (const p of points) {
      yMin = Math.min(yMin, p.min);
      yMax = Math.max(yMax, p.max);
    }
    if (!points.length) yMin = yMax = 0;
    else if (yMin === yMax) {
      const d = Math.max(1e-12, Math.abs(yMin) * 0.01);
      yMin -= d;
      yMax += d;
    }
    return { points, yMin, yMax, continuesRight: points.length > 0 && lastTime >= rasterEnd };
  }
  async transition(field, time, mode, signal) {
    const previous = async () => {
      let later = null,
        n = 0;
      for (const batch of this.batches(field, -Infinity, time, { reverse: true })) {
        for (const p of batch) {
          if (later && later.value !== p.value) return later.time;
          later = p;
        }
        if ((n += Math.max(batch.length, 1)) >= 8192) {
          await turn();
          signal?.throwIfAborted();
          n = 0;
        }
      }
      return later?.time ?? null;
    };
    const next = async () => {
      let last = this.before(field, time, true),
        n = 0;
      for (const batch of this.batches(field, time, Infinity)) {
        for (const p of batch) {
          if (p.time <= time) continue;
          if (!last || p.value !== last.value) return p.time;
          last = p;
        }
        if ((n += Math.max(batch.length, 1)) >= 8192) {
          await turn();
          signal?.throwIfAborted();
          n = 0;
        }
      }
      return null;
    };
    if (mode === 'previous' || mode === 'prev') return previous();
    if (mode === 'next') return next();
    const exact = this.before(field, time, true),
      prior = this.before(field, time, false);
    if (exact?.time === time && (!prior || exact.value !== prior.value)) return time;
    const l = await previous(),
      r = await next();
    return l == null ? r : r == null || time - l <= r - time ? l : r;
  }
  frameAt(time) {
    for (let k = this.blockAt(time); k >= 0; k--) {
      const b = this.blocks[k];
      if (!b.count) continue;
      const i = bound(b.count, (j) => b.time + j * b.period > time) - 1;
      if (i >= 0) return { b, i, time: b.time + i * b.period };
    }
    return null;
  }
  image(frame, ...args) {
    if (!frame) return null;
    const { image, recordBytes } = this.layout;
    return renderImage(
      image,
      (offset, length) => this.readBytes(frame.b.at + frame.i * recordBytes + offset, length),
      ...args,
    );
  }
  frameLuma(b, i) {
    this.lumaCache ??= new Map();
    const key = b.at + i * this.layout.recordBytes;
    if (!this.lumaCache.has(key)) {
      if (this.lumaCache.size >= 8192) this.lumaCache.delete(this.lumaCache.keys().next().value);
      this.lumaCache.set(key, this.image({ b, i }, 8, 8, 0, 8, true));
    }
    return this.lumaCache.get(key);
  }
  async analysisSamples(field, {start, end, limit, last}, signal) {
    const rows = [];
    if (field) {
      for (const batch of this.batches(field, start, end, {reverse: last})) {
        for (const row of batch) {
          rows.push(row);
          if (rows.length === limit) return last ? rows.reverse() : rows;
        }
        await turn();
        signal?.throwIfAborted();
      }
    } else {
      const first = Math.max(0, bound(this.blocks.length, i => this.blocks[i].time >= start) - 1);
      const stop = bound(this.blocks.length, i => this.blocks[i].time >= end);
      for (let k = last ? stop-1 : first; last ? k >= first : k < stop; last ? k-- : k++) {
        const b = this.blocks[k];
        const lo = bound(b.count, i => b.time + i*b.period >= start);
        const hi = bound(b.count, i => b.time + i*b.period >= end);
        for (let i = last ? hi-1 : lo; last ? i >= lo : i < hi; last ? i-- : i++) {
          rows.push({time: b.time + i*b.period, value: this.frameLuma(b, i)});
          if (rows.length === limit) return last ? rows.reverse() : rows;
          if (!(rows.length % 32)) { await turn(); signal?.throwIfAborted(); }
        }
      }
    }
    return last ? rows.reverse() : rows;
  }
  async filmstrip(trace, r, signal) {
    const raster = frameRaster(this.layout.image, trace);
    const frames = [];
    // Choose the last frame starting in each occupied column, plus the candidate entering on the left.
    const frameBefore = (time) => {
      const blockIndex = bound(this.blocks.length, (i) => this.blocks[i].time >= time) - 1;
      for (let k = blockIndex; k >= 0; k--) {
        const b = this.blocks[k];
        const i = bound(b.count, (j) => b.time + j * b.period >= time) - 1;
        if (i >= 0) return { b, i, time: b.time + i * b.period };
      }
    };
    const add = (frame) => {
      if (!frame) return;
      const x = Math.floor((frame.time - r.t0) / r.dt),
        prev = frames.at(-1);
      if (x + raster.width <= 0 || prev?.time === frame.time) return;
      if (prev?.x === x) frames.pop();
      frames.push({ ...frame, x });
    };
    add(frameBefore(r.t0));
    for (let x = 0; x < r.width; x++) add(frameBefore(r.t0 + (x + 1) * r.dt));
    const items = [];
    for (let i = 0; i < frames.length; i++) {
      const frame = frames[i];
      const crop = visibleCrop(raster, frame.x, frames[i + 1]?.x ?? Infinity, r.width);
      if (!crop) continue;
      const { src } = this.image(frame, raster.bitmapHeight, raster.bitmapWidth, crop.left, crop.width);
      items.push({ ...crop.item, time: frame.time, src });
      await turn();
      signal?.throwIfAborted();
    }
    return { items };
  }
  inspect(time, includeImage = true, previewSize) {
    const k = this.blockAt(time);
    if (k < 0) return null;
    return this.inspectBlock(this.blocks[k], time, includeImage, previewSize);
  }
  inspectBlock(b, time, includeImage = true, previewSize, payload) {
    const l = this.layout;
    const result = {
      streamId: this.id,
      time: b.time,
      end: b.end,
      timeslot: b.tick,
      size: b.size,
      blockCount: this.blocks.length,
      header: {},
      records: [],
    };
    if (l.kind === 'values' && b.size) {
      const bytes = payload ?? this.readBytes(b.at, b.size);
      const header = l.fields.filter((f) => f.section === 'header'),
        fields = l.fields.filter((f) => f.section === 'content');
      result.header = Object.fromEntries(header.map((f) => [f.name, decoded(l, f, bytes, 0, true)]));
      for (let i = 0; i < b.count; i++) {
        result.records.push(
          Object.fromEntries(
            fields.map((f) => [f.name, decoded(l, f, bytes, l.headerBytes + i * l.recordBytes, true)]),
          ),
        );
      }
    } else if (l.kind === 'image' && b.count && includeImage) {
      const size = previewDimensions(l.image, previewSize);
      const frame = this.frameAt(time);
      if (frame) result.image = { ...this.image(frame, size.height, size.width), time: frame.time };
    }
    return result;
  }
  exportBlock(b) {
    const { kind, audio, image, recordBytes } = this.layout;
    const bytes = this.readBytes(b.at, b.size);
    const block = { time: b.time, end: b.end, timeslot: b.tick, size: b.size };
    if (kind === 'audio') {
      if (b.count) block.audio = { src: wav(audio, bytes), start: b.time, end: b.end, framePeriod: b.period };
      return block;
    }
    block.sdsPayloadBase64 = bytes.toString('base64');
    if (kind === 'values') return Object.assign(block, this.inspectBlock(b, b.time, false, undefined, bytes));
    if (b.count) {
      block.frames = [];
      for (let i = 0; i < b.count; i++) {
        const frame = bytes.subarray(i * recordBytes, (i + 1) * recordBytes);
        const read = (offset, length) => frame.subarray(offset, offset + length);
        const luma = renderImage(image, read, 8, 8, 0, 8, true);
        block.frames.push({ time: b.time + i * b.period, luma, ...renderImage(image, read) });
      }
      block.image = block.frames[0];
    }
    return block;
  }
  *audioBlocks(start, end) {
    const { recordBytes } = this.layout;
    const first = Math.max(0, bound(this.blocks.length, (i) => this.blocks[i].time >= start) - 1);
    for (let k = first; k < this.blocks.length && this.blocks[k].time < end; k++) {
      const b = this.blocks[k];
      if (!b.count || b.end <= start || b.end <= b.time) continue;
      yield { start: b.time, end: b.end, period: b.period, count: b.count,
        read: (first, count) => this.readBytes(b.at + first * recordBytes, count * recordBytes) };
    }
  }
  audio(start, end) {
    start = Math.max(this.start, start);
    end = Math.min(this.end, end);
    if (end <= start) return null;
    const wave = pcmPlayback(this.layout.audio, start, end, 1e9, this.audioBlocks(start, end));
    return { src: 'data:audio/wav;base64,' + Buffer.from(wave.buffer).toString('base64'), start, end };
  }
}

module.exports = { SdsStream, bound, turn };
