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

const { RecordingSnapshot, boundary } = require('../viewer-backend/recording');

/** Adapts decoded, timestamped source observations to the common trace and inspection contracts. */
class TraceSnapshot extends RecordingSnapshot {
  constructor(title, sourceId, records, diagnostics = [], scopes = new Map()) {
    const groups = new Map();
    for (const row of records) {
      if (!Number.isFinite(row.time)) continue;
      let group = groups.get(row.stream);
      if (!group) {
        group = {
          id: row.stream,
          kind: 'values',
          label: row.stream,
          fields: new Map(),
          blocks: [],
          quality: [],
        };
        groups.set(group.id, group);
      }
      let field = group.fields.get(row.id);
      if (!field) {
        field = {
          id: row.id,
          streamId: group.id,
          fieldName: row.label,
          label: row.label,
          unit: row.unit || '',
          graphType: row.kind === 'event' || row.kind === 'state' ? 3 : 1,
          samples: [],
          rangeScopeIds: [],
        };
        group.fields.set(row.id, field);
      }
      field.samples.push(row);
      // Several channel observations can come from the same acquisition record.
      const previous = group.blocks.at(-1);
      if (!row.original || previous?.time !== row.time || previous.records[0] !== row.original) {
        group.blocks.push({
          time: row.time,
          end: row.time,
          records: [row.original || { value: row.value }],
          size: row.size || 0,
          timeslot: row.cycles !== undefined ? String(row.cycles) : undefined,
        });
      }
      if (row.unreliable) group.quality.push({ time: row.time, end: row.time, what: 2 });
      if (row.overflow) group.quality.push({ time: row.time, end: row.time, what: 4 });
      if (row.outOfRange) group.quality.push({ time: row.time, end: row.time, what: 5 });
    }
    const signals = [],
      streams = [],
      tree = [],
      rangeScopes = [],
      contents = [];
    let start = Infinity,
      end = -Infinity;
    for (const group of groups.values()) {
      group.blocks.sort((a, b) => a.time - b.time);
      const fields = [...group.fields.values()];
      if (!scopes.has(group.id)) scopes.set(group.id, scopes.size + 1);
      const scope = scopes.get(group.id);
      if (group.quality.length) rangeScopes.push({ id: scope, scope: 'stream', streamId: group.id });
      const metadata = [];
      for (const f of fields) {
        f.samples.sort((a, b) => a.time - b.time);
        if (group.quality.length) f.rangeScopeIds = [scope];
        const { samples, ...description } = f;
        signals.push(description);
        metadata.push({ ...description, signalId: f.id, name: f.label });
      }
      const lo = group.blocks[0].time,
        hi = group.blocks.at(-1).time;
      start = Math.min(start, lo);
      end = Math.max(end, hi);
      streams.push({
        id: group.id,
        label: group.label,
        kind: group.kind,
        blockCount: group.blocks.length,
        fields: metadata,
        start: lo,
        end: hi,
      });
      tree.push({
        id: group.id,
        label: group.label,
        kind: 'group',
        children: metadata.map((f) => ({ ...f, kind: 'signal' })),
      });
      contents.push({
        id: group.id,
        label: group.label,
        kind: group.kind,
        blocks: group.blocks,
        signals: fields,
        quality: group.quality,
      });
    }
    if (!groups.size) start = end = 0;
    const catalogue = {
      sourceId,
      title,
      label: title,
      unit: 'ns',
      signals,
      streams,
      tree,
      rangeScopes,
      diagnostics,
      range: { start, end },
    };
    super({ label: title, unit: 'ns', start, end, catalogue, streams: contents, tags: [] });
  }
}

class TraceSource {
  constructor(title, id, host) {
    this.title = title;
    this.id = id;
    this.host = host;
    this.diagnostics = [];
    this.scopes = new Map();
    this.reader = new TraceSnapshot(title, id, [], [], this.scopes);
  }
  publish(records) {
    const old = this.reader.catalogue;
    this.reader = new TraceSnapshot(this.title, this.id, records, this.diagnostics.slice(), this.scopes);
    const cat = this.reader.catalogue;
    const signature = (c) => JSON.stringify(c.signals.map((s) => [s.id, s.graphType, s.rangeScopeIds]));
    if (signature(cat) !== signature(old)) this.host.notify?.('catalogue');
    this.host.notify?.('data', { range: cat.range });
  }
  catalogue() {
    return this.reader.catalogue;
  }
  snapshot() {
    return this.reader;
  }
  fit(p) {
    return this.reader.fit(p);
  }
  cursor(p) {
    return this.reader.cursor(p);
  }
  transition(p) {
    return this.reader.transition(p);
  }
  inspect(p) {
    return this.reader.inspect(p);
  }
  navigate(p) {
    return this.reader.navigate(p);
  }
  ranges(id, req) {
    return this.reader.ranges(id, req);
  }
  readAnalysisSamples(query, ctx) {
    return this.reader.readAnalysisSamples(query, ctx);
  }
  viewport(trace, req, ctx) {
    return this.reader.viewport(trace, req, ctx.signal);
  }
  statistics(p) {
    return this.reader.statistics(p);
  }
  exportCsv(p, ctx) {
    return this.reader.exportCsv(p, ctx);
  }
  exportCapture(p) {
    return this.reader.exportCapture(p);
  }
}
module.exports = { TraceSource, TraceSnapshot, boundary };
