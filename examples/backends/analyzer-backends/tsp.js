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

const { setTimeout: delay } = require('node:timers/promises');
const { parseExact } = require('./integers');

function asInt(value) {
  if (
    typeof value === 'bigint' ||
    Number.isSafeInteger(value) ||
    (typeof value === 'string' && /^-?\d+$/.test(value))
  )
    return BigInt(value);
  throw new Error('Expected an exact TSP integer.');
}
function cell(value) {
  return value?.content ?? value?.text ?? value?.label ?? value;
}
function label(entry) {
  return String(entry.labels?.[0] || entry.name || entry.id);
}

class TspSource {
  constructor(options, host) {
    this.base = String(options.url || 'http://127.0.0.1:8080/tsp/api').replace(/\/$/, '');
    this.host = host;
    this.fetch = options.fetch || fetch;
    this.entries = new Map();
    this.groups = [];
    this.diagnostics = [];
  }
  async request(url, body, signal) {
    const deadline = AbortSignal.timeout(60000);
    const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
    for (;;) {
      const response = await this.fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body,
        signal: combined,
      });
      if (!response.ok) throw new Error('TSP ' + response.status + ' for ' + url);
      const data = parseExact(await response.text());
      if (data?.status === 'RUNNING') {
        await delay(170, null, { signal: combined });
        continue;
      }
      if (data?.status && data.status !== 'COMPLETED') throw new Error(data.statusMessage || data.status);
      return data;
    }
  }
  absolute(time) {
    return this.origin + BigInt(Math.max(0, Math.min(this.duration, Math.floor(time))));
  }
  relative(time) {
    return Number(asInt(time) - this.origin);
  }
  body(start, end, count, extra = {}) {
    const fields = [
      '"requested_timerange":{"start":' +
        this.absolute(start) +
        ',"end":' +
        this.absolute(end) +
        ',"nbTimes":' +
        Math.max(1, Math.trunc(count)) +
        '}',
    ];
    for (const [k, v] of Object.entries(extra)) {
      const data = Array.isArray(v)
        ? '[' + v.map((i) => asInt(i).toString()).join(',') + ']'
        : JSON.stringify(v);
      fields.push(JSON.stringify(k) + ':' + data);
    }
    return '{"parameters":{' + fields.join(',') + '}}';
  }
  async open(options) {
    const all = await this.request(this.base + '/experiments', undefined, this.host.signal);
    const e = options.experimentId
      ? all.find((item) => (item.UUID || item.uuid) === options.experimentId)
      : all[0];
    if (!e) throw new Error('No matching indexed TSP experiment.');
    const id = e.UUID || e.uuid;
    this.exp = this.base + '/experiments/' + encodeURIComponent(id);
    let exp = await this.request(this.exp, undefined, this.host.signal);
    const start = Date.now();
    while (exp.indexingStatus === 'RUNNING' && Date.now() - start < 60000) {
      await delay(200, null, { signal: this.host.signal });
      exp = await this.request(this.exp, undefined, this.host.signal);
    }
    if (exp.indexingStatus === 'RUNNING') throw new Error('TSP experiment is still indexing.');
    this.origin = asInt(exp.start ?? exp.startTime);
    this.duration = this.relative(exp.end ?? exp.endTime);
    this.title = exp.name || id;
    this.id = 'tsp:' + this.exp;
    const outputs = await this.request(this.exp + '/outputs', undefined, this.host.signal);
    for (const output of outputs) {
      const family = { TREE_TIME_XY: 'XY', TIME_GRAPH: 'timeGraph', TABLE: 'table' }[output.type];
      if (!family) continue;
      const url = this.exp + '/outputs/' + family + '/' + encodeURIComponent(output.id);
      try {
        let leaves;
        if (family === 'table') {
          const res = await this.request(url + '/columns', this.body(0, this.duration, 2), this.host.signal);
          const cols = res.model || res;
          const ts = cols.find((c) => /^timestamp ns$/i.test(c.name));
          if (!ts) {
            this.diagnostics.push(label(output) + ' has no numeric Timestamp ns column.');
            continue;
          }
          leaves = [{ id: 0, name: output.name || output.id, columns: cols, tsId: ts.id }];
        } else {
          const res = await this.request(url + '/tree', this.body(0, this.duration, 2), this.host.signal);
          const entries = res.model?.entries || [],
            parents = new Set(entries.map((e) => String(e.parentId)));
          leaves = entries.filter((e) => !parents.has(String(e.id)));
        }
        const signals = leaves.map((leaf) => {
          const key = JSON.stringify([output.id, String(leaf.id)]);
          const graphType = family === 'XY' ? 1 : 3;
          const description = {
            id: key,
            streamId: output.id,
            label: label(leaf),
            fieldName: label(leaf),
            graphType,
            analysis: family === 'XY' ? {kind: 'scalar'} : undefined,
            rangeScopeIds: [],
            precision: family === 'XY' ? 'provider-sampled' : 'provider',
            unit: leaf.unit || '',
          };
          this.entries.set(key, { leaf, output, url, family, description });
          return description;
        });
        const starts = leaves
          .map((e) => e.start ?? e.startTime)
          .filter((t) => t != null)
          .map((t) => this.relative(t));
        const ends = leaves
          .map((e) => e.end ?? e.endTime)
          .filter((t) => t != null)
          .map((t) => this.relative(t));
        this.groups.push({
          id: output.id,
          label: output.name || output.id,
          kind: 'values',
          fields: signals.map((s) => ({ ...s, name: s.label, signalId: s.id })),
          start: starts.length ? starts.reduce((a, b) => Math.min(a, b)) : 0,
          end: ends.length ? ends.reduce((a, b) => Math.max(a, b)) : this.duration,
        });
      } catch (error) {
        if (this.host.signal?.aborted) throw error;
        this.diagnostics.push(output.id + ': ' + error.message);
      }
    }
    return this;
  }
  catalogue() {
    const signals = [...this.entries.values()].map((e) => e.description);
    return {
      sourceId: this.id,
      title: this.title,
      label: this.title,
      unit: 'ns',
      range: { start: 0, end: this.duration },
      streams: this.groups,
      signals,
      tree: this.groups.map((g) => ({
        id: g.id,
        label: g.label,
        kind: 'group',
        children: g.fields.map((f) => ({ ...f, kind: 'signal' })),
      })),
      rangeScopes: [],
      diagnostics: this.diagnostics,
      capabilities: ['fit', 'cursor', 'transition', 'navigate', 'inspect'],
    };
  }
  fit({ streamIds } = {}) {
    const groups = this.groups.filter((g) => !streamIds || streamIds.includes(g.id));
    if (!groups.length) return null;
    return { start: Math.min(...groups.map((g) => g.start)), end: Math.max(...groups.map((g) => g.end)) };
  }
  entry(id) {
    const entry = this.entries.get(id);
    if (!entry) throw Object.assign(new Error('Unknown TSP signal.'), { code: 'unknownTarget' });
    return entry;
  }
  async observations(entry, start, end, width, signal) {
    if (end < 0 || start > this.duration) return [];
    let rows = [];
    if (entry.family === 'table') {
      let index = 0;
      for (;;) {
        const columns = entry.leaf.columns.map((c) => c.id);
        const body = this.body(start, end, Math.max(2, width), {
          requested_table_index: index,
          requested_table_count: 512,
          requested_table_column_ids: columns,
        });
        const model = (await this.request(entry.url + '/lines', body, signal)).model;
        const lines = model?.lines || [];
        const ordered = model?.columnIds || columns;
        const i = ordered.findIndex((c) => String(c) === String(entry.leaf.tsId));
        if (i < 0) throw new Error('TSP event reply is missing the timestamp column.');
        for (const line of lines) {
          const time = this.relative(cell(line.cells[i]));
          if (time >= start && time <= end)
            rows.push({ time, end: time, text: line.cells.map(cell).join(' · '), records: line.cells });
        }
        index += lines.length;
        if (
          !lines.length ||
          (model.size != null && index >= Number(model.size)) ||
          (model.size == null && lines.length < 512)
        )
          break;
      }
    } else {
      const body = this.body(start, end, Math.max(2, width), { requested_items: [entry.leaf.id] });
      const model = (
        await this.request(entry.url + (entry.family === 'XY' ? '/xy' : '/states'), body, signal)
      ).model;
      if (entry.family === 'XY') {
        const series = model?.series?.find((s) => String(s.seriesId) === String(entry.leaf.id));
        for (let i = 0; i < (series?.xValues?.length || 0); i++) {
          const value = series.yValues[i];
          if (typeof value === 'number' && Number.isFinite(value))
            rows.push({ time: this.relative(series.xValues[i]), value });
        }
      } else {
        const states = model?.rows?.find((r) => String(r.entryId) === String(entry.leaf.id))?.states || [];
        rows = states.map((s) => ({
          time: this.relative(s.start),
          end: this.relative(s.end),
          text: String(s.label ?? s.value ?? ''),
        }));
      }
    }
    return rows.sort((a, b) => a.time - b.time);
  }
  async readAnalysisSamples({ signalId, start, end, limit, last }, ctx) {
    const rows = (await this.observations(this.entry(signalId), start, end, Math.max(2, limit), ctx.signal))
      .filter((row) => row.time >= start && row.time < end && Number.isFinite(row.value));
    return last ? rows.slice(-limit) : rows.slice(0, limit);
  }
  async viewport(trace, req, ctx) {
    const rasterEnd = req.t0 + req.width * req.dt;
    const e = this.entry(trace.signalId),
      rows = await this.observations(
        e,
        req.t0 - req.dt,
        rasterEnd,
        req.width + 1,
        ctx.signal,
      );
    const columns = new Map();
    for (const row of rows) {
      let x = Math.floor((row.time - req.t0) / req.dt);
      if (x >= req.width) continue;
      if (e.family !== 'XY') {
        if (row.end < req.start) continue;
        x = Math.max(0, x);
        const x2 = Math.min(req.width, Math.max(x + 1, Math.ceil((row.end - req.t0) / req.dt)));
        columns.set(x, { x, x2, text: row.text });
      } else {
        x = Math.max(-1, x);
        const p = columns.get(x);
        if (!p || x < 0) columns.set(x, { x, min: row.value, max: row.value, next: row.value });
        else {
          p.min = Math.min(p.min, row.value);
          p.max = Math.max(p.max, row.value);
          p.next = row.value;
        }
      }
    }
    if (e.family === 'XY' && !columns.has(-1) && req.t0 > 0) {
      const previous = await this.cursor({ signalId: trace.signalId, time: Math.ceil(req.t0) - 1 }, ctx);
      if (previous)
        columns.set(-1, { x: -1, min: previous.value, max: previous.value, next: previous.value });
    }
    if (e.family !== 'XY') return { items: [...columns.values()] };
    let continuesRight = false;
    if (columns.size && rasterEnd <= this.duration) {
      continuesRight = rows.some((row) => row.time >= rasterEnd);
      if (!continuesRight) {
        // The experiment is indexed before use. Reuse the signal's last provider observation.
        if (e.lastSampleTime === undefined) {
          const last = await this.cursor({ signalId: trace.signalId, time: this.duration }, ctx);
          e.lastSampleTime = last?.time ?? -Infinity;
        }
        continuesRight = e.lastSampleTime >= rasterEnd;
      }
    }
    if (e.lastSampleTime !== undefined && rows.length)
      e.lastSampleTime = Math.max(e.lastSampleTime, rows.at(-1).time);
    if (!continuesRight && columns.size === 1) columns.delete(-1);
    return { points: [...columns.values()].sort((a, b) => a.x - b.x), continuesRight };
  }
  async cursor({ signalId, time }, ctx) {
    const e = this.entry(signalId);
    if (time < 0) return null;
    // Ask the provider for the last observation at its available precision, expanding over empty intervals.
    let end = Math.min(time, this.duration),
      span = 1;
    for (;;) {
      const start = Math.max(0, end - span);
      const rows = await this.observations(e, start, end, 3, ctx.signal);
      const row = rows.filter((r) => r.time <= time).at(-1);
      if (row)
        return {
          ...row,
          value: row.value ?? row.text,
          display: row.value ?? row.text,
          unit: e.description.unit,
          precision: e.description.precision,
        };
      if (start === 0) return null;
      end = start;
      span *= 8;
    }
  }
  async inspect({ streamId, time }, ctx) {
    const entries = [...this.entries.values()].filter((e) => e.output.id === streamId);
    const records = [];
    for (const e of entries) {
      const last = await this.cursor({ signalId: e.description.id, time }, ctx);
      if (last) records.push({ signal: e.description.label, ...last });
    }
    return records.length ? { streamId, time, records, header: {} } : null;
  }

  async neighbor(entry, time, next, inclusive, ctx) {
    let edge = Math.min(this.duration, Math.max(0, time)),
      span = 1;
    for (;;) {
      const start = next ? edge : Math.max(0, edge - span),
        end = next ? Math.min(this.duration, edge + span) : edge;
      const rows = await this.observations(entry, start, end, Math.min(1024, end - start + 1), ctx.signal);
      const inWindow = rows.filter((r) =>
        entry.family === 'timeGraph' ? r.end >= start && r.time <= end : r.time >= start && r.time <= end,
      );
      const times = [];
      if (entry.family === 'XY') {
        let previous =
          start > 0 ? await this.cursor({ signalId: entry.description.id, time: start - 1 }, ctx) : null;
        for (const row of inWindow) {
          if (!previous || previous.value !== row.value) times.push(row.time);
          previous = row;
        }
      } else for (const row of inWindow) times.push(row.time);
      const found = next
        ? times.find((t) => (inclusive ? t >= time : t > time))
        : times.findLast((t) => (inclusive ? t <= time : t < time));
      if (found !== undefined) return { time: found, precision: entry.description.precision };
      if (next ? end >= this.duration : start <= 0) return null;
      edge = next ? end : start;
      span *= 8;
    }
  }
  async transition({ signalId, time, mode }, ctx) {
    const e = this.entry(signalId);
    if (mode === 'next') return this.neighbor(e, time, true, false, ctx);
    if (mode === 'prev' || mode === 'previous') return this.neighbor(e, time, false, false, ctx);
    if (mode !== 'snap') throw new Error('Expected next, previous or snap.');
    const [left, right] = await Promise.all([
      this.neighbor(e, time, false, true, ctx),
      this.neighbor(e, time, true, true, ctx),
    ]);
    if (!left) return right;
    if (!right) return left;
    return time - left.time <= right.time - time ? left : right;
  }
  async navigate({ streamIds, time, mode }, ctx) {
    const entries = [...this.entries.values()].filter((e) => !streamIds || streamIds.includes(e.output.id));
    const next = mode === 'next';
    const answers = await Promise.all(entries.map((e) => this.neighbor(e, time, next, false, ctx)));
    return answers.filter(Boolean).sort((a, b) => (next ? a.time - b.time : b.time - a.time))[0] || null;
  }
}
module.exports = { TspSource };
