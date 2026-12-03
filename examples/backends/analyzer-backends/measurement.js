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

const fs = require('node:fs/promises');
const { TraceSource, TraceSnapshot, boundary } = require('./capture');

const rates = [160000, 80000, 40000, 20000, 5000];
const streamId = 'ULINKplus';
const channels = [
  { id: 'current', label: 'Current', unit: 'A' },
  { id: 'voltage', label: 'Voltage', unit: 'V' },
  { id: 'coreClock', label: 'Core clock', unit: 'Hz' },
];

class MeasurementSource extends TraceSource {
  constructor(options, host) {
    super(options.title || 'ULINKplus measurements', options.sourceId || 'ulinkplus', host);
    this.samples = [];
    this.zero = 0;
    this.rate = options.filterHz || 160000;
    this.frozen = false;
    this.measurementRange = options.currentRange || null;
    if (
      this.measurementRange &&
      !(
        Number.isFinite(this.measurementRange.min) &&
        Number.isFinite(this.measurementRange.max) &&
        this.measurementRange.min < this.measurementRange.max
      )
    )
      throw new Error('currentRange requires finite minimum and maximum current in amps.');
    if (!rates.includes(this.rate)) throw new Error('Invalid measurement filter frequency.');
    this.publicMethods = ['appendMeasurements'];
  }
  static async open(options, host) {
    const source = new MeasurementSource(options, host);
    const samples = options.path
      ? JSON.parse(await fs.readFile(options.path, 'utf8'))
      : options.samples || [];
    source.appendMeasurements({ samples });
    return source;
  }
  catalogue() {
    const cat = super.catalogue();
    const filters = rates.map((hz) => ({ id: hz, label: hz / 1000 + ' kHz' }));
    return {
      ...cat,
      signals: cat.signals.map((s) => ({ ...s, filters, canCalibrate: s.id === 'current' })),
      filterHz: this.rate,
      filterRates: rates,
      zero: this.zero,
      frozen: this.frozen,
      capabilities: [
        'fit',
        'cursor',
        'transition',
        'inspect',
        'navigate',
        'statistics',
        'setFilter',
        'calibrate',
        'freeze',
        'resume',
        'exportCapture',
        'exportCsv',
      ],
    };
  }
  appendMeasurements({ samples }) {
    if (!Array.isArray(samples)) throw new Error('Expected a list of measurement samples.');
    let prev = this.samples.at(-1)?.time ?? -Infinity;
    for (const sample of samples) {
      if (!Number.isFinite(sample.time) || sample.time < prev || !Number.isFinite(sample.current)) {
        throw new Error('Measurements must carry an ordered wall-clock time in ns and current in A.');
      }
      for (const key of ['voltage', 'coreClock']) {
        if (sample[key] != null && !Number.isFinite(sample[key]))
          throw new Error('Invalid ' + key + ' sample.');
      }
      prev = sample.time;
    }
    for (const sample of samples) this.samples.push({ ...sample });
    if (!this.frozen) this.rebuild(false);
    return { count: this.samples.length };
  }
  outside(value) {
    return this.measurementRange && (value < this.measurementRange.min || value > this.measurementRange.max);
  }
  observation(ch, value, time, outOfRange, original) {
    return {
      time, id: ch.id, stream: streamId, label: ch.label, unit: ch.unit, kind: 'xy',
      value: value - (ch.id === 'current' ? this.zero : 0),
      outOfRange: ch.id === 'current' && outOfRange, original,
    };
  }
  *acquiredObservations() {
    for (const sample of this.samples) {
      for (const ch of channels) {
        const raw = sample[ch.id];
        if (raw == null) continue;
        const row = this.observation(ch, raw, sample.time, Boolean(this.outside(sample.current)), sample);
        if (ch.id === 'current') row.rawValue = raw;
        yield row;
      }
    }
  }
  exportCapture(params = {}, ctx = {}) {
    if (params.measurementsOnly === true) return super.exportCapture(params);
    ctx.signal?.throwIfAborted();
    const capture = new TraceSnapshot(this.title, this.id, this.acquiredObservations(), this.diagnostics, this.scopes)
      .exportCapture(params);
    for (const stream of capture.streams) {
      for (const field of stream.signals) field.inspectionSamples = this.reader.fields.get(field.id)?.samples || [];
    }
    return capture;
  }
  navigate(params) {
    if (!this.reader.streamIds(params).has(streamId)) return null;
    const count = this.frozen ? this.frozenCount : this.samples.length;
    const next = (params.mode || params.direction) === 'next';
    const position = Math.min(count, boundary(this.samples, params.time, next));
    const index = next ? position : position - 1;
    return index >= 0 && index < count ? { time: this.samples[index].time } : null;
  }
  rebuild(exact) {
    const input = this.frozen ? this.samples.slice(0, this.frozenCount) : this.samples;
    const records = [];
    if (!input.length) {
      this.publish(records);
      return;
    }
    const width = 1e9 / this.rate;
    let bin,
      held = {};
    const push = (ch, value, time, outOfRange, count) => {
      records.push(this.observation(ch, value, time, outOfRange, {
        filterHz: this.rate, rawSamples: count, precision: exact ? 'time-weighted' : 'live',
      }));
    };
    const flush = (end, nextStart) => {
      if (!bin) return;
      for (const ch of channels) {
        const values = bin.values[ch.id];
        if (exact && held[ch.id] != null) {
          const duration = end - values.last;
          values.duration += duration;
          values.integral += duration * held[ch.id];
        }
        if (!values.count && !values.duration) continue;
        const value =
          exact && values.duration > 0 ? values.integral / values.duration : values.sum / values.count;
        push(ch, value, bin.start, bin.outOfRange, values.count);
        // Represent empty filter cells by one held sample until real data resumes.
        if (exact && end < nextStart && held[ch.id] != null && held[ch.id] !== value)
          push(ch, held[ch.id], end, this.outside(held.current), 0);
      }
    };
    for (let i = 0; i < input.length; i++) {
      const sample = input[i],
        cell = Math.floor((sample.time - input[0].time) / width);
      if (!bin || bin.cell !== cell) {
        const start = input[0].time + cell * width;
        if (bin) flush(bin.start + width, start);
        bin = {
          cell,
          start,
          outOfRange: exact && start < sample.time && this.outside(held.current),
          values: {},
        };
        for (const ch of channels)
          bin.values[ch.id] = { count: 0, sum: 0, duration: 0, integral: 0, last: start };
      }
      bin.outOfRange ||= Boolean(this.outside(sample.current));
      for (const ch of channels) {
        const v = sample[ch.id];
        if (v == null) continue;
        const values = bin.values[ch.id];
        if (exact && held[ch.id] != null) {
          const duration = sample.time - values.last;
          values.duration += duration;
          values.integral += held[ch.id] * duration;
        }
        held[ch.id] = v;
        values.last = sample.time;
        values.count++;
        values.sum += v;
      }
    }
    flush(input.at(-1).time, input.at(-1).time);
    this.publish(records);
  }
  setFilter({ frequency, filterHz, value }) {
    const rate = frequency ?? filterHz ?? value;
    if (!rates.includes(rate)) throw new Error('Unsupported filter frequency.');
    this.rate = rate;
    this.rebuild(this.frozen);
    this.host.notify?.('catalogue');
    return { filterHz: rate };
  }
  calibrate({ time, clear = false, enabled = true, signalId = 'current' }) {
    if (signalId !== 'current') throw new Error('Zero correction requires the current channel.');
    if (clear || !enabled) this.zero = 0;
    else {
      const view = this.frozen ? this.samples.slice(0, this.frozenCount) : this.samples;
      const idx = boundary(view, time, true) - 1;
      if (idx < 0 || !Number.isFinite(time))
        throw new Error('No current measurement at the calibration time.');
      this.zero = this.samples[idx].current;
    }
    this.rebuild(this.frozen);
    this.host.notify?.('catalogue');
    return { zero: this.zero };
  }
  statistics({ signalId = 'current', start, end }) {
    const samples = this.frozen ? this.samples.slice(0, this.frozenCount) : this.samples;
    if (!samples.length || !channels.some((c) => c.id === signalId)) return null;
    start = Math.max(start ?? samples[0].time, samples[0].time);
    end = Math.min(end ?? samples.at(-1).time, samples.at(-1).time);
    if (end <= start) return null;
    const from = Math.max(0, boundary(samples, start, true) - 1);
    let sum = 0,
      dt = 0,
      min = Infinity,
      max = -Infinity,
      count = 0;
    for (let i = from; i < samples.length && samples[i].time < end; i++) {
      if (!Number.isFinite(samples[i][signalId])) continue;
      const value = samples[i][signalId] - (signalId === 'current' ? this.zero : 0);
      const duration = Math.min(end, samples[i + 1]?.time ?? end) - Math.max(start, samples[i].time);
      if (duration <= 0) continue;
      sum += value * duration;
      dt += duration;
      min = Math.min(min, value);
      max = Math.max(max, value);
      count++;
    }
    return dt
      ? {
          count,
          min,
          max,
          mean: sum / dt,
          duration: dt,
          ...(signalId === 'current' ? { chargeC: sum / 1e9, charge: sum / 1e9 } : {}),
        }
      : null;
  }
  freeze() {
    if (!this.frozen) {
      this.frozen = true;
      this.frozenCount = this.samples.length;
      this.rebuild(true);
      this.host.notify?.('catalogue');
    }
    return { frozen: true };
  }
  resume() {
    this.frozen = false;
    this.rebuild(false);
    this.host.notify?.('catalogue');
    return { frozen: false };
  }
}
module.exports = { MeasurementSource };
