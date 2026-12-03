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

const { createHash } = require('node:crypto');
const { setImmediate: yieldTurn } = require('node:timers/promises');
const path = require('node:path');
const { timeSlotBlocks } = require('../viewer-backend/recording');
const { latestPerSignal, comparisonInspection } = require('../viewer-backend/comparison-inspection');

const streamId = 'comparison';
const graphTypes = [{ handle: 1, name: 'XyGraph', version: '1.0' }];
const fail = (message, code = 'invalidRequest') => Object.assign(new Error(message), { code });
const combine = (ranges) => {
  const valid = ranges.filter(Boolean);
  return valid.length
    ? { start: Math.min(...valid.map((r) => r.start)), end: Math.max(...valid.map((r) => r.end)) }
    : null;
};
const included = (p) => !p.streamIds || p.streamIds.includes(streamId);
const canExport = (part) => part.cat.capabilities?.includes('exportCapture') && typeof part.source.exportCapture === 'function';
function localTime(params, anchor) {
  const result = { ...params };
  for (const key of ['time', 't0', 'start', 'end'])
    if (typeof result[key] === 'number') result[key] += anchor;
  return result;
}
function alignedRange(r, anchor) {
  return r && { start: r.start - anchor, end: r.end - anchor };
}
function alignedSamples(rows, anchor, start, end) {
  const samples = [];
  for (const row of rows) {
    const time = row.time - anchor;
    if (time >= start && time <= end) samples.push({
      ...row, sourceTime: row.time, time,
      ...(Number.isFinite(row.end) && { end: row.end - anchor }),
    });
  }
  return samples;
}
function identify(part) {
  return {
    sourceId: part.cat.sourceId,
    sourceStreamId: part.sig.streamId,
    sourceSignalId: part.sig.id,
    sourceAnchor: part.anchor,
  };
}
function inView(part, row) {
  return row && {
    ...row,
    ...identify(part),
    comparisonSignalId: part.id,
    sourceTime: row.time,
    time: row.time - part.anchor,
  };
}
function limits(results) {
  let lo = Infinity,
    hi = -Infinity;
  for (const outcome of results)
    if (outcome.status === 'fulfilled') {
      for (const p of outcome.value.points) {
        lo = Math.min(lo, p.min, p.next);
        hi = Math.max(hi, p.max, p.next);
      }
    }
  if (!Number.isFinite(lo)) return { yMin: 0, yMax: 0 };
  if (lo === hi) {
    const margin = Math.max(1e-12, Math.abs(lo) * 0.01);
    lo = Math.max(-Number.MAX_VALUE, lo - margin);
    hi = Math.min(Number.MAX_VALUE, hi + margin);
  }
  return { yMin: lo, yMax: hi };
}

/** Each underlying owner receives its own local times. All returned coordinates use the overlay clock. */
class Comparison {
  constructor(parts, options) {
    this.parts = parts;
    this.label = options.label || 'Recording comparison';
    this.id =
      'comparison:' +
      createHash('sha256')
        .update(JSON.stringify(parts.map((p) => [p.cat.sourceId, p.sig.id, p.anchor, p.name])))
        .digest('hex');
    this.sessions = new Map();
    this.scopes = new Map();
    this.scopeIds = new Map();
    this.trackScopes();
  }
  trackScopes() {
    this.scopes.clear();
    this.infoSignals = new Map();
    for (const p of this.parts) {
      p.rangeScopeIds = (p.sig?.rangeScopeIds || []).map((original) => {
        const key = JSON.stringify([p.id, original]);
        if (!this.scopeIds.has(key)) this.scopeIds.set(key, this.scopeIds.size + 1);
        const mapped = this.scopeIds.get(key);
        const sourceScope = p.cat.rangeScopes?.find(scope => scope.id === original);
        const signalIds = sourceScope?.infoLane?.signalIds?.flatMap(id => {
          if (id === p.sig.id) return [p.id];
          const signal = p.cat.signals.find(s => s.id === id && s.streamId === p.sig.streamId && s.infoOnly && s.graphType === 3);
          if (!signal) return [];
          const mappedId = JSON.stringify([p.id, id]);
          this.infoSignals.set(mappedId, { part: p, signal });
          return [mappedId];
        });
        this.scopes.set(mapped, { part: p, original, sourceScope, signalIds });
        return mapped;
      });
    }
  }
  async refresh() {
    await Promise.all(
      this.parts.map(async (p) => {
        const cat = await p.source.catalogue({});
        p.cat = cat;
        const sig = cat.signals.find(
          (s) => s.id === p.originalId && s.graphType === 1 && (s.unit || '') === p.unit,
        );
        p.sig = sig;
      }),
    );
    this.trackScopes();
  }
  requirePart(id) {
    const p = this.parts.find((p) => p.id === id && p.sig);
    if (!p) throw fail('The source signal is unavailable.', 'unknownTarget');
    return p;
  }
  selection(ctx = {}) {
    const id = ctx.sessionId || 0;
    if (!this.sessions.has(id)) this.sessions.set(id, { shown: true, hidden: new Set() });
    return this.sessions.get(id);
  }
  async catalogue(ctx = {}) {
    await this.refresh();
    const state = this.selection(ctx);
    const active = this.parts.filter((p) => p.sig);
    const signals = active.map((p) => ({
      id: p.id,
      label: p.name,
      fieldName: p.name,
      unit: p.unit,
      streamId,
      graphType: 1,
      hidden: state.hidden.has(p.id),
      rangeScopeIds: p.rangeScopeIds,
      analysis: p.sig.analysis,
      ...identify(p),
    }));
    const infoSignals = [...this.infoSignals].map(([id, { part, signal }]) => ({
      ...signal, ...identify(part), sourceSignalId: signal.id, id, streamId,
      rangeScopeIds: (signal.rangeScopeIds || []).map(scope => this.scopeIds.get(JSON.stringify([part.id, scope])))
        .filter(scope => part.rangeScopeIds.includes(scope)),
    }));
    const range = await this.fit({});
    const blockCount = active.reduce(
      (count, p) => count + (p.cat.streams.find((s) => s.id === p.sig.streamId)?.blockCount || 0),
      0,
    );
    const stream = {
      id: streamId,
      label: this.label,
      kind: 'values',
      description: 'Aligned recordings',
      fields: signals.map((s) => ({
        name: s.fieldName,
        label: s.label,
        section: 'header',
        unit: s.unit,
        signalId: s.id,
        hidden: s.hidden,
      })),
      blockCount,
      sharedYScale: true,
      inspectionMode: latestPerSignal,
      hidden: !state.shown,
      start: range?.start,
      end: range?.end,
    };
    return {
      sourceId: this.id,
      title: this.label,
      label: this.label,
      unit: this.parts[0].cat.unit,
      origin: 0,
      graphTypes: infoSignals.length ? [...graphTypes, { handle: 3, name: 'Slices', version: '1.0' }] : graphTypes,
      range,
      streams: [stream],
      signals: [...signals, ...infoSignals],
      tree: [
        {
          id: streamId,
          label: this.label,
          kind: 'group',
          children: signals.map((s) => ({ ...s, signalId: s.id, kind: 'signal' })),
        },
      ],
      diagnostics: this.parts.flatMap((p) =>
        p.sig ? (p.cat.diagnostics || []).map((s) => p.name + ' — ' + s) : [p.name + ' — signal unavailable'],
      ),
      rangeScopes: [...this.scopes].map(([id, { part, sourceScope, signalIds }]) => {
        const scope = { id, streamId, scope: 'substream', signalId: part.id };
        if (sourceScope?.blockTimeSlots) scope.blockTimeSlots = true;
        if (sourceScope?.infoLane) {
          scope.infoLane = {
            ...sourceScope.infoLane,
            id: 'scope:' + id,
            label: sourceScope.infoLane.label + ' · ' + part.name,
            ...(signalIds && { signalIds }),
          };
        }
        return scope;
      }),
      capabilities: [
        'fit',
        'cursor',
        'transition',
        ...(active.some(p => p.cat.capabilities?.includes('timeSlot') &&
          p.cat.rangeScopes?.some(s => s.blockTimeSlots && p.sig.rangeScopeIds?.includes(s.id)))
          ? ['timeSlot'] : []),
        'inspect',
        'navigate',
        'statistics',
        'saveSelection',
        ...(this.parts.every(canExport) ? ['exportCsv', 'exportCapture'] : []),
      ],
    };
  }
  async fit(params = {}) {
    if (!included(params)) return null;
    return combine(
      this.parts
        .filter((p) => p.sig)
        .map((p) => {
          const stream = p.cat.streams.find((s) => s.id === p.sig.streamId);
          return alignedRange(
            stream && Number.isFinite(stream.start) && Number.isFinite(stream.end) ? stream : p.cat.range,
            p.anchor,
          );
        }),
    );
  }
  async snapshot(req, ctx = {}) {
    const parts = new Map(),
      scopes = new Map(this.scopes),
      infoSignals = this.infoSignals,
      data = new Map();
    const selected = req.traces || [];
    // Pin the original sources before starting any reads, including independently changing live owners.
    try {
      for (const p of this.parts.filter((p) => p.sig)) {
        const reader = await p.source.snapshot?.(localTime(req, p.anchor), ctx);
        parts.set(p.id, { ...p, reader: reader || p.source, release: reader?.release?.bind(reader) });
      }
    } catch (e) {
      await Promise.all([...parts.values()].map((p) => p.release?.()));
      throw e;
    }
    const read = (trace) => {
      if (!data.has(trace.signalId))
        data.set(
          trace.signalId,
          (async () => {
            const info = infoSignals.get(trace.signalId);
            const p = parts.get(info?.part.id ?? trace.signalId);
            if (!p) throw fail('Comparison signal is unavailable.', 'unknownTarget');
            return p.reader.viewport({ ...trace, signalId: info?.signal.id ?? p.sig.id }, localTime(req, p.anchor), ctx);
          })(),
        );
      return data.get(trace.signalId);
    };
    let shared;
    return {
      readAnalysisSamples: async (q) => {
        const p = parts.get(q.signalId);
        if (!p) throw fail('Unknown comparison input', 'unknownTarget');
        const rows = await p.reader.readAnalysisSamples({ ...localTime(q, p.anchor), signalId: p.sig.id }, ctx);
        return rows.map((r) => ({ time: r.time - p.anchor, value: r.value }));
      },
      viewport: async (trace) => {
        const values = await read(trace);
        if (trace.graphType !== 1 || trace.scale?.mode === 'fixed') return values;
        const automatic = selected.filter((t) => t.graphType === 1 && !t.analysis && t.scale?.mode !== 'fixed');
        shared ??= Promise.allSettled((automatic.length ? automatic : [trace]).map(read)).then(limits);
        return { ...values, ...(await shared) };
      },
      ranges: async (id) => {
        const scope = scopes.get(id),
          p = scope && parts.get(scope.part.id);
        if (!p) throw fail('Unknown comparison range scope.', 'unknownTarget');
        return p.reader.ranges(scope.original, localTime(req, p.anchor), ctx);
      },
      release: () => Promise.all([...parts.values()].map((p) => p.release?.())),
    };
  }
  async readAnalysisSamples(query, ctx = {}) {
    const p = this.requirePart(query.signalId);
    const rows = await p.source.readAnalysisSamples({ ...localTime(query, p.anchor), signalId: p.sig.id }, ctx);
    return rows.map((r) => ({time: r.time - p.anchor, value: r.value}));
  }
  async viewport(trace, req, ctx = {}) {
    const shot = await this.snapshot(req, ctx);
    try {
      return await shot.viewport(trace);
    } finally {
      await shot.release();
    }
  }
  async ranges(id, req, ctx) {
    const scope = this.scopes.get(id);
    if (!scope) throw fail('Unknown comparison range scope.', 'unknownTarget');
    return scope.part.source.ranges(scope.original, localTime(req, scope.part.anchor), ctx);
  }
  async query(method, params, ctx = {}) {
    const p = this.requirePart(params.signalId);
    return inView(p, await p.source[method]({ ...localTime(params, p.anchor), signalId: p.sig.id }, ctx));
  }
  cursor(p, ctx) {
    return this.query('cursor', p, ctx);
  }
  transition(p, ctx) {
    return this.query('transition', p, ctx);
  }
  async timeSlot(params, ctx) {
    const scope = this.scopes.get(params.scopeId);
    if (!scope) return null;
    const { part, original } = scope;
    if (!part.cat.capabilities?.includes('timeSlot') || typeof part.source.timeSlot !== 'function')
      throw fail('This input only provides rasterized time slots.', 'unsupportedFormat');
    const slot = await part.source.timeSlot({ ...localTime(params, part.anchor), scopeId: original }, ctx);
    return slot ? { time: slot.time - part.anchor, end: slot.end - part.anchor } : null;
  }
  async statistics(params, ctx) {
    const p = this.requirePart(params.signalId);
    return p.source.statistics({ ...localTime(params, p.anchor), signalId: p.sig.id }, ctx);
  }
  async navigate(params, ctx) {
    if (!included(params)) return null;
    const rows = await Promise.all(
      this.parts
        .filter((p) => p.sig)
        .map(async (p) =>
          inView(
            p,
            await p.source.navigate(
              {
                ...localTime(params, p.anchor),
                streamIds: [p.sig.streamId],
              },
              ctx,
            ),
          ),
        ),
    );
    const next = (params.direction || params.mode) === 'next';
    return rows.filter(Boolean).sort((a, b) => (next ? a.time - b.time : b.time - a.time))[0] || null;
  }
  async inspect(params, ctx) {
    if (params.streamId !== streamId) throw fail('Unknown comparison stream.', 'unknownTarget');
    const parts = this.parts.filter((p) => p.sig);
    const readings = await Promise.all(
      parts.map(async (p) => [p.name, await this.cursor({ signalId: p.id, time: params.time }, ctx)]),
    );
    return comparisonInspection(streamId, readings);
  }
  saveSelection({ streamId: id, fieldName, visible }, ctx) {
    if (id !== streamId || typeof visible !== 'boolean') throw fail('Invalid comparison selection.');
    const state = this.selection(ctx);
    if (fieldName == null) state.shown = visible;
    else {
      const p = this.parts.find((p) => p.name === fieldName);
      if (!p) throw fail('Unknown comparison field.');
      if (visible) state.hidden.delete(p.id);
      else state.hidden.add(p.id);
    }
    return { persisted: false };
  }
  async exportCapture(params = {}, ctx = {}) {
    ctx.signal?.throwIfAborted();
    const measurements = params.measurementsOnly === true;
    const selected = measurements && params.signalIds ? new Set(params.signalIds) : null;
    const start = measurements ? (params.start ?? -Infinity) : -Infinity;
    const end = measurements ? (params.end ?? Infinity) : Infinity;
    const cat = await this.catalogue(ctx),
      infoInputs = [...this.infoSignals],
      infoSignals = [],
      streams = [],
      quality = [],
      extents = [],
      timeSlotsByScope = {},
      tags = [],
      seenTagScopes = new Set(),
      signals = [],
      times = new Set();
    const parts = included(params)
      ? this.parts.filter((p) => (!measurements || p.sig) && (!selected || selected.has(p.id))).map((p) => ({ ...p }))
      : [];
    for (const p of parts) {
      if (!p.sig) throw fail('Missing comparison input: ' + p.name, 'readFailed');
      if (!canExport(p)) throw fail('Source capture is unavailable for ' + p.name, 'unsupportedFormat');
      const annotations = measurements ? [] : infoInputs.filter(([, info]) => info.part.id === p.id);
      const query = { streamIds: [p.sig.streamId], signalIds: [p.sig.id, ...annotations.map(([, info]) => info.signal.id)] };
      if (measurements) Object.assign(query, { measurementsOnly: true }, localTime({ start, end }, p.anchor));
      const capture = await p.source.exportCapture(query, ctx);
      const original = capture.streams.find((s) => s.id === p.sig.streamId);
      const field = original?.signals.find((s) => s.id === p.sig.id);
      if (!field) throw fail('The selected signal is unavailable in the source export.', 'readFailed');
      const signal = {
        ...cat.signals.find((s) => s.id === p.id),
        samples: alignedSamples(field.samples, p.anchor, start, end),
      };
      if (Array.isArray(field.inspectionSamples))
        signal.inspectionSamples = alignedSamples(field.inspectionSamples, p.anchor, start, end);
      signals.push(signal);
      if (measurements) continue;
      for (const [id, info] of annotations) {
        const field = original.signals.find(s => s.id === info.signal.id);
        if (!field) throw fail('The selected InfoLane signal is unavailable in the source export.', 'readFailed');
        infoSignals.push({
          ...cat.signals.find(s => s.id === id),
          samples: alignedSamples(field.samples, p.anchor, start, end),
        });
      }
      const desc = capture.catalogue.streams.find((s) => s.id === p.sig.streamId);
      extents.push(alignedRange(Number.isFinite(desc?.start) && Number.isFinite(desc?.end) ? desc : capture, p.anchor));
      for (const block of original.blocks || []) times.add(block.time - p.anchor);
      for (const scope of capture.catalogue.rangeScopes || []) {
        const mapped = this.scopeIds.get(JSON.stringify([p.id, scope.id]));
        if (!mapped) continue;
        const slots = timeSlotBlocks(original, scope);
        if (slots) timeSlotsByScope[mapped] = slots.map((b) => ({
          time: b.time - p.anchor,
          end: b.end - p.anchor,
          ...(b.timeslot != null && { timeslot: b.timeslot }),
        }));
      }
      for (const r of original.quality || []) {
        const scope =
          r.rangeScopeId == null
            ? p.rangeScopeIds[0]
            : this.scopeIds.get(JSON.stringify([p.id, r.rangeScopeId]));
        if (scope)
          quality.push({ ...r, time: r.time - p.anchor, end: r.end - p.anchor, rangeScopeId: scope });
      }
      const sourceTagScopes = new Set();
      for (const tag of capture.tags || []) {
        const key = JSON.stringify([p.cat.sourceId, p.anchor, tag.scope, tag.streamId]);
        if (seenTagScopes.has(key)) continue;
        sourceTagScopes.add(key);
        const time = tag.time - p.anchor, end = (tag.end ?? tag.time) - p.anchor;
        tags.push({
          ...tag, time, end,
          streamId: tag.streamId == null ? null : streamId,
          sourceId: p.cat.sourceId, sourceStreamId: tag.streamId, sourceLabel: p.name,
        });
        extents.push({ start: time, end });
      }
      for (const key of sourceTagScopes) seenTagScopes.add(key);
      ctx.signal?.throwIfAborted();
    }
    if (parts.length) {
      const blocks = [];
      const cursors = signals.map(() => 0);
      for (const time of [...times].sort((a, b) => a - b)) {
        const header = Object.fromEntries(signals.map((signal, i) => {
          const rows = signal.inspectionSamples ?? signal.samples;
          while (cursors[i] < rows.length && rows[cursors[i]].time <= time) cursors[i]++;
          const row = rows[cursors[i] - 1];
          return [signal.fieldName, row?.display ?? row?.value ?? ''];
        }));
        blocks.push({ time, end: time, header, records: [], size: null });
      }
      streams.push({
        id: streamId,
        label: this.label,
        kind: 'values',
        sharedYScale: true,
        inspectionMode: latestPerSignal,
        signals: [...signals, ...infoSignals],
        blocks,
        quality,
        timeSlotsByScope,
      });
      if (!measurements) {
        cat.range = combine(extents);
        Object.assign(cat.streams[0], cat.range, { blockCount: blocks.length });
      }
    }
    if (tags.length) {
      tags.sort((a, b) => a.time - b.time);
      const scopeId = this.scopeIds.size + 1;
      const signal = { id: '$tags', streamId: '$tags', label: 'Data tags', graphType: 2, rangeScopeIds: [scopeId] };
      cat.signals.push(signal);
      cat.tree.unshift({ id: signal.id, kind: 'signal', signalId: signal.id, label: signal.label });
      cat.graphTypes = [...cat.graphTypes, { handle: 2, name: 'Tags', version: '1.0' }];
      cat.rangeScopes.push({ id: scopeId, streamId: '$tags', scope: 'stream' });
    }
    return {
      label: this.label,
      unit: cat.unit,
      start: Number.isFinite(start) ? start : (cat.range?.start ?? 0),
      end: Number.isFinite(end) ? end : (cat.range?.end ?? 0),
      catalogue: cat,
      streams,
      tags,
    };
  }
  async exportCsv(params = {}, ctx = {}) {
    const capture = await this.exportCapture({ ...params, measurementsOnly: true }, ctx);
    const sep = params.separator || ',',
      row = (fields) => fields.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(sep);
    const signals = capture.streams[0]?.signals || [];
    const hasTimeslots = signals.some(sig => sig.samples.some(sample => sample.timeslot != null));
    const header = ['Wall clock (' + capture.unit + ')', 'Source', 'Signal', 'Value'];
    if (hasTimeslots) header.push('Timeslot');
    const rows = [row(header)];
    for (const sig of signals)
      if (!params.signalIds || params.signalIds.includes(sig.id)) {
        for (const sample of sig.samples)
          if (sample.time >= (params.start ?? -Infinity) && sample.time <= (params.end ?? Infinity)) {
            const fields = [sample.time, sig.label, sig.sourceSignalId, sample.value];
            if (hasTimeslots) fields.push(sample.timeslot ?? '');
            rows.push(row(fields));
            if (rows.length % 8192 === 0) {
              await yieldTurn();
              ctx.signal?.throwIfAborted();
            }
          }
      }
    return rows.join('\n') + '\n';
  }
  closeSession(ctx) {
    this.sessions.delete(ctx.sessionId);
    return Promise.all(this.parts.map((p) => p.source.closeSession?.(ctx)));
  }
  async dispose() {
    await Promise.all(this.parts.map((p) => p.source.dispose?.()));
  }
}

async function openSource(options, host = {}) {
  if (!Array.isArray(options?.sources) || options.sources.length < 2)
    throw fail('A comparison needs at least two signals.');
  const parts = [],
    opened = [],
    names = new Set();
  try {
    for (const [i, item] of options.sources.entries()) {
      if (!path.isAbsolute(item.adapterPath)) throw fail('Expected an absolute backend adapter path.');
      const adapter = require(item.adapterPath);
      const source = await adapter.openSource(item.sourceOptions, host);
      opened.push(source);
      let cat = await source.catalogue({});
      if (cat.loading && source.whenIndexed) {
        await source.whenIndexed();
        cat = await source.catalogue({});
      }
      const sig = cat.signals.find((s) => s.id === item.signalId && s.graphType === 1);
      if (!sig) throw fail('Expected a scalar XyGraph signal in ' + cat.title);
      if (parts.length && (parts[0].unit !== (sig.unit || '') || parts[0].cat.unit !== cat.unit))
        throw fail(
          'The signals must use the same value unit and their recordings must declare the same wall-clock unit.',
        );
      const anchor = item.anchor === undefined ? cat.range?.start : item.anchor;
      if (!Number.isFinite(anchor))
        throw fail('A finite recording start or explicit wall-clock anchor is required.');
      const base = item.displayName || cat.label + ' — ' + sig.label;
      let name = base;
      for (let n = 2; names.has(name); n++) name = base + ' (' + n + ')';
      names.add(name);
      parts.push({
        id: 'trace-' + (i + 1),
        source,
        cat,
        sig,
        originalId: sig.id,
        name,
        unit: sig.unit || '',
        anchor,
      });
    }
    return new Comparison(parts, options);
  } catch (e) {
    await Promise.allSettled(opened.map((s) => s.dispose?.()));
    throw e;
  }
}

module.exports = { openSource };
