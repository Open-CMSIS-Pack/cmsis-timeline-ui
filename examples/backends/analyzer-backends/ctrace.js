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
const net = require('node:net');
const { TraceSource, TraceSnapshot } = require('./capture');
const { csvRecords } = require('./csv');
const { parseExact } = require('./integers');

const columns = ['cycles', 'stream', 'type', 'index', 'value', 'pc', 'address', 'note'];
const subscriptionKinds = ['dtrace', 'exception', 'context-state', 'overflow', 'terminal'];

class CycleClock {
  constructor(hz, originCycles, originTime = 0) {
    if (!Number.isFinite(hz) || hz <= 0)
      throw new Error('A positive trace clockHz is required for cycle timestamps.');
    this.hz = hz;
    this.origin = originCycles == null ? null : BigInt(originCycles);
    this.originTime = originTime;
  }
  map(input) {
    if ((typeof input === 'number' && !Number.isSafeInteger(input)) || input == null || input === '')
      return null;
    const cycles = BigInt(input);
    if (this.origin === null) this.origin = cycles;
    return {
      time: this.originTime + (Number(cycles - this.origin) * 1e9) / this.hz,
      cycles: cycles.toString(),
    };
  }
}

function numeric(raw, type) {
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  if (!type) return n;
  const view = new DataView(new ArrayBuffer(4));
  view.setUint32(0, n, true);
  switch (type) {
    case 'i8':
      return view.getInt8(0);
    case 'i16':
      return view.getInt16(0, true);
    case 'i32':
      return view.getInt32(0, true);
    case 'u8':
      return view.getUint8(0);
    case 'u16':
      return view.getUint16(0, true);
    case 'u32':
      return view.getUint32(0, true);
    case 'f32':
      return view.getFloat32(0, true);
    default:
      throw new Error('Unsupported decoded value type ' + type);
  }
}

function decoded(event, clock, options) {
  const time = clock.map(event.tcyc ?? event.cycles);
  if (!time) return null;
  const stream = String(event.stream || options.stream || 'Trace');
  const type = event.kind ?? event.type;
  // Live decoder "index" is the transport offset. Only CSV uses this field for the lane.
  const index = String(
    event.comparator ??
      event.channel ??
      event.number ??
      event.exception?.number ??
      (event.kind == null ? event.index : '') ??
      '',
  );
  const id = JSON.stringify([stream, type, index]);
  const meta = options.fields?.[id] || {};
  const raw = event.value ?? event.data ?? event.byte;
  const isScalar = ['dtrace', 'dwt', 'itm', 'itm-software', 'terminal-char', 'counter', 'timestamp'].includes(
    type,
  );
  let value = isScalar ? numeric(raw, meta.type) : null;
  if (value != null) value = value * (meta.scale ?? 1) + (meta.offset ?? 0);
  const state = ['context-state', 'exception'].includes(type);
  return {
    ...time,
    id,
    stream,
    label: meta.label || [type, index].filter(Boolean).join(' '),
    unit: meta.unit || '',
    kind: value != null ? 'xy' : state ? 'state' : 'event',
    value: value ?? 0,
    display: value ?? event.state ?? event.exception?.action ?? event.note ?? String(raw ?? type),
    original: event,
    overflow: type === 'overflow' || Boolean(event.overflow),
    unreliable: event.timestampReliable === false,
  };
}

class CtraceSource extends TraceSource {
  constructor(options, host) {
    super(options.title || 'ctrace', options.sourceId || options.path || 'ctrace-live', host);
    this.options = options;
    this.clock = new CycleClock(options.clockHz, options.originCycles, options.originTime);
    this.raw = [];
    this.records = [];
    this.stopped = false;
    this.frozen = false;
    this.connections = new Map();
    if (
      options.maxLiveRecords != null &&
      !(Number.isSafeInteger(options.maxLiveRecords) && options.maxLiveRecords > 0)
    )
      throw new Error('maxLiveRecords must be a positive integer.');
    this.publicMethods = ['originalRecords', 'originalCsv'];
  }
  static async open(options, host) {
    const source = new CtraceSource(options, host);
    if (options.path) {
      source.csv = await fs.readFile(options.path, 'utf8');
      const rows = csvRecords(source.csv),
        header = rows.shift()?.cells || [];
      if (
        header.length !== columns.length ||
        !header.every((c, i) => c === columns[i] || (i === 3 && c === 'source'))
      )
        throw new Error('Unsupported ctrace CSV header.');
      for (const rec of rows) {
        if (!rec.cells.length) continue;
        if (rec.cells.length !== columns.length)
          throw new Error('Expected eight ctrace columns at row ' + rec.row);
        const event = Object.fromEntries(columns.map((key, i) => [key, rec.cells[i]]));
        source.append(event);
      }
      source.commit();
    } else {
      for (const kind of subscriptionKinds) {
        const connection = { kind, replay: true };
        source.connections.set(kind, connection);
        source.connect(connection);
      }
    }
    return source;
  }
  append(event) {
    this.raw.push(event);
    const row = decoded(event, this.clock, this.options);
    if (row) this.records.push(row);
    else if (!this.diagnostics.includes('Untimed records are available in originalRecords.'))
      this.diagnostics.push('Untimed records are available in originalRecords.');
    const limit = !this.options.path && this.options.maxLiveRecords;
    if (limit && this.raw.length > limit + Math.floor(limit / 8)) {
      this.raw.splice(0, this.raw.length - limit);
      const retained = new Set(this.raw);
      this.records = this.records.filter((r) => retained.has(r.original));
    }
  }
  commit() {
    if (this.frozen || this.stopped) return;
    this.publish(this.records);
  }
  updateSoon() {
    if (this.timer || this.stopped || this.frozen) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.commit();
    }, 100);
    this.timer.unref?.();
  }
  connect(connection) {
    const socket = net.createConnection({
      host: this.options.host || '127.0.0.1',
      port: this.options.port ?? 4555,
    });
    connection.socket = socket;
    socket.setEncoding('utf8');
    let pending = '',
      acked = false;
    socket.on('connect', () =>
      socket.write(
        JSON.stringify({
          type: 'subscribe',
          subscription: { kind: connection.kind },
          replay: connection.replay,
        }) + '\n',
      ),
    );
    socket.on('data', (chunk) => {
      pending += chunk;
      let end;
      while ((end = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 1);
        if (!line.trim()) continue;
        try {
          const m = parseExact(line);
          if (m.type === 'hello' && m.protocol !== 'ctrace.events.v1')
            throw new Error('Unsupported decoded trace protocol.');
          if (m.type === 'subscribed') {
            acked = m.subscription?.kind === connection.kind;
            if (acked) connection.replay = false;
          }
          const kind = connection.kind === 'terminal' ? 'terminal-char' : connection.kind;
          if (acked && m.type === 'event' && m.event?.kind === kind) {
            const event = connection.interrupted ? { ...m.event, timestampReliable: false } : m.event;
            connection.interrupted = false;
            this.append(event);
            this.updateSoon();
          }
        } catch (error) {
          socket.destroy(error);
          return;
        }
      }
      if (pending.length > 1048576) socket.destroy(new Error('Invalid ctrace JSON line.'));
    });
    socket.on('error', (error) => {
      this.diagnostics = [error.message];
      this.host.notify?.('catalogue');
    });
    socket.on('close', () => {
      if (this.stopped) return;
      connection.interrupted = acked;
      this.diagnostics = ['Decoded trace connection interrupted: ' + connection.kind];
      this.host.notify?.('catalogue');
      connection.retry = setTimeout(() => this.connect(connection), 1000);
      connection.retry.unref?.();
    });
  }
  catalogue() {
    return {
      ...super.catalogue(),
      diagnostics: this.diagnostics.slice(),
      capabilities: [
        'cursor',
        'transition',
        'fit',
        'inspect',
        'navigate',
        'statistics',
        'freeze',
        'resume',
        'exportCsv',
        'exportCapture',
      ],
    };
  }
  originalRecords() {
    return this.raw;
  }
  exportCapture(params = {}, ctx = {}) {
    if (params.measurementsOnly === true) return super.exportCapture(params);
    ctx.signal?.throwIfAborted();
    const snapshot = new TraceSnapshot(this.title, this.id, this.records, this.diagnostics.slice(), this.scopes);
    if (this.raw.length !== this.records.length) {
      const timed = new Set(this.records.map((row) => row.original));
      snapshot.capture.untimedRecords = this.raw.filter((record) => !timed.has(record)).map((record) => ({
        streamId: String(record.stream || this.options.stream || 'Trace'), record,
      }));
    }
    return snapshot.exportCapture(params);
  }
  originalCsv() {
    return this.csv || null;
  }
  freeze() {
    this.commit();
    this.frozen = true;
    return { frozen: true };
  }
  resume() {
    this.frozen = false;
    this.commit();
    return { frozen: false };
  }
  dispose() {
    this.stopped = true;
    clearTimeout(this.timer);
    for (const c of this.connections.values()) {
      clearTimeout(c.retry);
      c.socket?.destroy();
    }
  }
}
module.exports = { CtraceSource, CycleClock };
