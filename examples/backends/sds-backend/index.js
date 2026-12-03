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
const { SourceFileObserver } = require('./watch');
const path = require('node:path');
const { parse } = require('yaml');
const { SdsStream, bound, turn } = require('./stream');
const { rangeRecord, timeSlotRanges, findTimeSlot, sliceViewport } = require('../viewer-backend/recording');
const { resolveInput, listRecordings, persistSelection } = require('./project');
const { readSpeechPrompts } = require('./speech-prompts');

const sourceSignal = (stream, section, name) => JSON.stringify([stream, section, name]);
const errorCode = (message, code = 'unknownTarget') => Object.assign(new Error(message), { code });
const visibleTag = (tag, ids) => !tag.streamId || ids.has(tag.streamId);
function descriptorSelection(d) {
  return { visible: d.display !== 'hide', hidden: new Set(d['hide-values'] || []) };
}

class SdsRecording {
  constructor(input, descriptor, host = {}) {
    this.input = input;
    this.host = host;
    this.descriptor = descriptor;
    const recordings = descriptor.descriptors
      .map((d) => d.recording)
      .filter(Boolean)
      .sort();
    this.sourceId = JSON.stringify([
      descriptor.project?.file || '',
      descriptor.directory,
      descriptor.label,
      recordings,
    ]);
    this.streams = new Map();
    this.fields = new Map();
    this.sessions = new Map();
    this.defaults = new Map();
    this.classes = new Map();
    this.errors = new Map();
    this.tags = [];
    this.tagErrors = [];
    this.tagFiles = [];
    this.watchers = [];
    this.pending = new Map();
    this.indexLifetime = new AbortController();
    this.publicMethods = ['listTagFiles'];
  }
  async open(progressive = false) {
    const firstByRate = new Map();
    let origin = Infinity,
      scope = 1;
    // Inspect just the first storage header of each stream to fix its time origin before publishing any row.
    for (const d of this.descriptor.descriptors) {
      const scopeId = scope++;
      this.defaults.set(d.name, descriptorSelection(d));
      let stream;
      try {
        stream = new SdsStream(d);
        stream.scopeId = scopeId;
        const first = stream.prepareIndex(),
          rate = stream.layout.tickRate;
        for (const [name, labels] of stream.layout.classes) {
          const known = this.classes.get(name);
          if (known && (known.size !== labels.size || [...known].some(([k, v]) => labels.get(k) !== v)))
            throw Error('Conflicting project class ' + name);
        }
        for (const [name, labels] of stream.layout.classes) this.classes.set(name, labels);
        if (first !== null) {
          if (!firstByRate.has(rate)) firstByRate.set(rate, first);
          const reference = firstByRate.get(rate);
          let delta = first - reference;
          if (delta >= 0x80000000) delta -= 0x100000000;
          if (delta < -0x80000000) delta += 0x100000000;
          stream.firstTick = reference + delta;
          origin = Math.min(origin, (stream.firstTick * 1e9) / rate);
        }
        this.pending.set(d.name, stream);
      } catch (err) {
        stream?.close();
        this.errors.set(d.name, err);
      }
      this.host.signal?.throwIfAborted();
    }
    this.origin = Number.isFinite(origin) ? origin : 0;
    this.tagScope = scope;
    const signal = this.host.signal
      ? AbortSignal.any([this.indexLifetime.signal, this.host.signal])
      : this.indexLifetime.signal;
    const tasks = [...this.pending.values()].map((s) => this.indexStream(s, signal));
    this.indexed = Promise.all(tasks).then(async () => {
      if (this.closed) return;
      await this.readTags();
      if (!this.closed) {
        this.watchTags();
        if (this.published) {
          await this.host.notify?.('catalogue');
          await this.host.notify?.('data');
        }
      }
    });
    if (progressive && tasks.length > 1) {
      // On a small recording the complete catalogue and tags are available at registration.
      // Publish long indexes independently as soon as the first usable stream is available.
      let timer;
      const delay = new Promise((resolve) => {
        timer = setTimeout(resolve, 30);
      });
      try {
        await Promise.race([this.indexed, delay]);
      } finally {
        clearTimeout(timer);
      }
      if (this.pending.size && !this.streams.size) {
        await Promise.any(
          tasks.map(async (task) => {
            if (!(await task)) throw Error('Stream unavailable');
          }),
        ).catch(() => {});
      }
    } else await this.indexed;
    this.host.signal?.throwIfAborted();
    this.published = true;
    return this;
  }
  async indexStream(s, signal) {
    await turn();
    try {
      signal.throwIfAborted();
      await s.index(signal);
      signal.throwIfAborted();
      s.align(((s.firstTick ?? 0) * 1e9) / s.layout.tickRate - this.origin);
      if (s.layout.kind === 'audio' && s.blocks.length) {
        const prompts = await readSpeechPrompts(s, this.descriptor.project?.metadir);
        signal.throwIfAborted();
        if (prompts.length) {
          s.promptSignalId = sourceSignal(s.id, 'info', 'speech-prompts');
          this.fields.set(s.promptSignalId, {
            stream: s, slices: prompts.map(prompt => ({ ...prompt, kind: 'interval' })),
          });
        }
      }
      for (const f of s.layout.fields)
        if (f.count === 1) this.fields.set(sourceSignal(s.id, f.section, f.name), { stream: s, field: f });
      if (s.layout.kind === 'image') this.fields.set(sourceSignal(s.id, 'image', 'frame'), { stream: s });
      this.streams.set(s.id, s);
    } catch (err) {
      s.close();
      if (!this.closed) this.errors.set(s.id, err);
    } finally {
      this.pending.delete(s.id);
    }
    if (this.published && !this.closed) {
      await this.host.notify?.('catalogue');
      await this.host.notify?.('data');
    }
    return this.streams.has(s.id);
  }
  state(ctx = {}) {
    if (!ctx.sessionId) return this.defaults;
    if (!this.sessions.has(ctx.sessionId))
      this.sessions.set(
        ctx.sessionId,
        new Map([...this.defaults].map(([id, s]) => [id, { visible: s.visible, hidden: new Set(s.hidden) }])),
      );
    return this.sessions.get(ctx.sessionId);
  }
  closeSession(ctx) {
    this.sessions.delete(ctx.sessionId);
  }
  scopeStreams(params = {}, ctx) {
    if (Array.isArray(params.streamIds)) return new Set(params.streamIds);
    return new Set([...this.state(ctx)].filter(([, s]) => s.visible).map(([id]) => id));
  }
  tagPath(streamId) {
    if (streamId != null && !this.defaults.has(streamId)) throw errorCode('Unknown tag scope');
    return path.join(
      this.descriptor.directory,
      (streamId == null ? '' : streamId + '.') + this.descriptor.label + '.sds-tag.yml',
    );
  }
  tagLocations() {
    const files = new Map(),
      dirs = new Set([this.descriptor.directory]);
    for (const { name, recording } of this.descriptor.descriptors) {
      const filename = path.basename(this.tagPath(name));
      files.set(this.tagPath(name), name);
      if (recording) {
        const directory = path.dirname(recording);
        files.set(path.join(directory, filename), name);
        dirs.add(directory);
      }
    }
    for (const directory of dirs) files.set(path.join(directory, path.basename(this.tagPath())), null);
    return files;
  }
  async readTags() {
    const files = [],
      tags = [],
      errors = [];
    const sources = [...this.streams.values()].filter((s) => s.blocks.length);
    for (const [filename, streamId] of this.tagLocations()) {
      let txt;
      try {
        txt = await fs.readFile(filename, 'utf8');
      } catch (err) {
        if (err.code !== 'ENOENT') errors.push({ streamId, message: err.message });
        continue;
      }
      files.push(filename);
      try {
        const items = parse(txt)?.['sds-tag']?.tags;
        if (!Array.isArray(items)) throw Error('Expected sds-tag.tags list.');
        if (!items.length) continue;
        const s = streamId ? this.streams.get(streamId) : sources[0];
        if (!s || !s.blocks.length) throw Error('No source clock for data tags.');
        if (!streamId && sources.some((t) => t.layout.tickRate !== s.layout.tickRate))
          throw Error('Recording-wide tags require a common tick frequency.');
        const convert = (t) => {
          if (!Number.isInteger(t) || t < 0 || t > 0xffffffff) throw Error('Invalid tag timeslot');
          let d = t - s.blocks[0].tick;
          if (d < -0x80000000) d += 0x100000000;
          if (d > 0x80000000) d -= 0x100000000;
          return s.start + (d * 1e9) / s.layout.tickRate;
        };
        for (const t of items) {
          const vals = Array.isArray(t.value) ? t.value : [t.value];
          if (
            !vals.length ||
            vals.some((v) => !['number', 'string', 'boolean'].includes(typeof v)) ||
            new Set(vals).size !== vals.length
          )
            throw Error('Invalid tag value.');
          if (t.class) {
            const labels = this.classes.get(t.class);
            if (!labels || vals.some((v) => ![...labels.values()].includes(v)))
              throw Error('Invalid tag class label for ' + t.class);
          }
          const time = convert(t.timeslot),
            end = t['end-timeslot'] == null ? time : convert(t['end-timeslot']);
          if (t['end-timeslot'] != null && end <= time) throw Error('Invalid tag interval.');
          tags.push({
            time,
            end,
            text: vals.join(', '),
            scope: streamId ? 'stream' : 'recording',
            streamId,
            className: t.class,
          });
        }
      } catch (err) {
        errors.push({ streamId, message: path.basename(filename) + ': ' + err.message });
      }
    }
    this.tagFiles = files;
    this.tags = tags.sort((a, b) => a.time - b.time);
    this.tagErrors = errors;
  }
  watchTags() {
    if (!this.host.notify) return;
    const paths = [...this.tagLocations().keys()];
    let queue = Promise.resolve();
    this.watchers.push(
      new SourceFileObserver(paths, () => {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          queue = queue
            .then(async () => {
              if (this.closed) return;
              await this.readTags();
              if (!this.closed) {
                await this.host.notify('catalogue');
                await this.host.notify('data');
              }
            })
            .catch((err) => {
              this.tagErrors = [{ message: err.message }];
            });
        }, 80);
      }),
    );
  }
  listTagFiles() {
    return [...this.tagFiles];
  }
  async addTagFile({ streamId } = {}) {
    const locations = this.tagLocations();
    const existing = this.tagFiles.find((f) => locations.get(f) === (streamId ?? null));
    const file = existing || this.tagPath(streamId);
    try {
      await fs.writeFile(file, 'sds-tag:\n  tags: []\n', { flag: 'wx' });
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
    await this.readTags();
    await this.host.notify?.('catalogue');
    await this.host.notify?.('data');
    return { file, path: file };
  }
  async saveSelection({ streamId, fieldName, visible }, ctx = {}) {
    const state = this.state(ctx);
    if (!state.has(streamId) || typeof visible !== 'boolean') throw errorCode('Invalid stream selection');
    const layout = this.streams.get(streamId)?.layout;
    if (
      fieldName != null &&
      (layout?.kind !== 'values' || !layout.fields.some((f) => f.name === fieldName && f.count === 1))
    )
      throw errorCode('Unknown scalar field');
    const persisted = await persistSelection(this.descriptor.project, streamId, fieldName, visible);
    const apply = (s) => {
      if (fieldName == null) s.visible = visible;
      else if (visible) s.hidden.delete(fieldName);
      else s.hidden.add(fieldName);
    };
    apply(state.get(streamId));
    apply(this.defaults.get(streamId));
    // Other sessions keep their existing selections.
    return { persisted };
  }
  catalogue(ctx = {}) {
    const state = this.state(ctx),
      signals = [],
      streams = [],
      tree = [],
      rangeScopes = [],
      diagnostics = [];
    for (const d of this.descriptor.descriptors) {
      const s = this.streams.get(d.name),
        l = s?.layout,
        choice = state.get(d.name);
      const stream = {
        id: d.name,
        label: d.name,
        description: l?.description || '',
        kind: l?.kind || 'values',
        blockCount: s?.blocks.length || 0,
        fields: [],
        hidden: !choice.visible,
        status: s ? 'ready' : this.pending.has(d.name) ? 'loading' : 'error',
        error: this.errors.get(d.name)?.message,
        start: s?.start,
        end: s?.end,
      };
      if (l?.audio) stream.audio = l.audio;
      if (l?.image) {
        const { pixelFormat, width, height } = l.image;
        stream.image = { pixelFormat, width, height };
      }
      const children = [];
      const makeSignal = (id, label, graphType, fieldName, unit = '') => {
        const sig = {
          id,
          label,
          streamId: stream.id,
          graphType,
          fieldName,
          analysis: { kind: graphType === 4 ? 'luma' : 'scalar', duration: s.end - s.start,
            sampleRate: l.fields.some((f) => f.name === fieldName && f.section === 'header') ? undefined : l.sampleRate },
          unit,
          hidden: choice.hidden.has(fieldName),
          rangeScopeIds: [s.scopeId],
        };
        signals.push(sig);
        children.push({ ...sig, kind: 'signal', signalId: id });
        return id;
      };
      if (s) rangeScopes.push({
        id: s.scopeId,
        streamId: s.id,
        scope: 'stream',
        blockTimeSlots: true,
        ...(s.blocks.length > 0 && {
          infoLane: {
            id: 'timeslots:' + s.scopeId, label: 'Info', rangeTypes: [0x17],
            ...(s.promptSignalId && { signalIds: [s.promptSignalId] }),
          },
        }),
      });
      for (const f of l?.fields || []) {
        const signalId =
          f.count === 1
            ? makeSignal(sourceSignal(s.id, f.section, f.name), f.name, 1, f.name, f.unit)
            : undefined;
        stream.fields.push({
          name: f.name,
          label: f.name,
          section: f.section,
          unit: f.unit,
          hidden: choice.hidden.has(f.name),
          signalId,
        });
      }
      if (l?.image) makeSignal(sourceSignal(s.id, 'image', 'frame'), 'Frames', 4);
      if (s?.promptSignalId) signals.push({
        id: s.promptSignalId, streamId: s.id, label: 'Spoken words', graphType: 3,
        infoOnly: true, rangeScopeIds: [s.scopeId],
      });
      const vector = d['vector-3d'];
      if (s && vector != null) {
        const fields = Array.isArray(vector.fields)
          ? vector.fields.map(name => stream.fields.find(field => field.name === name))
          : [];
        const inputs = fields.map(field => field?.signalId);
        const label = vector.label ?? '3D vector';
        if (l.kind === 'values' && inputs.length === 3 && inputs.every(Boolean) &&
            new Set(inputs).size === 3 && fields.every(field => field.unit === fields[0].unit) &&
            typeof label === 'string' && label.trim()) {
          stream.vector3D = { inputs, label };
        } else {
          diagnostics.push(stream.id + ': vector-3d requires three distinct scalar fields with the same unit and a nonempty label.');
        }
      }
      streams.push(stream);
      tree.push({ id: stream.id, label: stream.label, kind: 'group', children });
    }
    if (this.tagFiles.length) {
      const sig = {
        id: '$tags',
        label: 'Data tags',
        streamId: '$tags',
        graphType: 2,
        rangeScopeIds: [this.tagScope],
      };
      signals.push(sig);
      tree.unshift({ ...sig, signalId: sig.id, kind: 'signal' });
      rangeScopes.push({ id: this.tagScope, streamId: '$tags', scope: 'stream' });
    }
    const names = { 1: 'XyGraph', 2: 'Tags', 3: 'Slices', 4: 'Filmstrip' };
    const graphTypes = [...new Set(signals.map((s) => s.graphType))].map((handle) => ({
      handle,
      name: names[handle],
      version: '1.0',
    }));
    return {
      sourceId: this.sourceId,
      title: 'SDS — ' + this.descriptor.label,
      label: this.descriptor.label,
      origin: this.origin,
      unit: 'ns',
      tree,
      streams,
      signals,
      graphTypes,
      loading: this.pending.size > 0,
      diagnostics: [...this.errors]
        .map(([n, e]) => n + ': ' + e.message)
        .concat(
          this.tagErrors.map((err) => err.message),
          [...this.pending.keys()].map((id) => id + ': indexing…'),
          diagnostics,
        ),
      range: this.range(),
      rangeScopes,
      hasTagFile: !!this.tagFiles.length,
      capabilities: [
        'fit',
        'cursor',
        'transition',
        'timeSlot',
        'inspect',
        'navigate',
        'media',
        'saveSelection',
        'addTagFile',
        'exportCapture',
        'statistics',
        'exportCsv',
      ],
    };
  }
  fit(params = {}, ctx = {}) {
    const ids = this.scopeStreams(params, ctx);
    let start = Infinity,
      end = -Infinity;
    for (const s of this.streams.values())
      if (ids.has(s.id) && s.blocks.length) {
        start = Math.min(start, s.start);
        end = Math.max(end, s.end);
      }
    for (const t of this.tags)
      if (visibleTag(t, ids)) {
        start = Math.min(start, t.time);
        end = Math.max(end, t.end);
      }
    return Number.isFinite(start) ? { start, end } : null;
  }
  range(streamIds = [...this.streams.keys()]) {
    return this.fit({ streamIds });
  }
  requireSignal(id) {
    const ref = this.fields.get(id);
    if (!ref) throw errorCode('Unknown signal ' + id);
    return ref;
  }
  requireStream(id) {
    const s = this.streams.get(id);
    const cause = this.errors.get(id);
    if (cause) throw errorCode(id + ': ' + cause.message, cause.code === 'unsupportedFormat' ? cause.code : 'readFailed');
    if (!s) throw errorCode('Unavailable stream ' + id);
    return s;
  }
  cursor({ signalId, time }) {
    const { stream, field } = this.requireSignal(signalId);
    return field ? stream.before(field, time, true) : null;
  }
  value(signalId, time) {
    return this.cursor({ signalId, time });
  }
  async transition({ signalId, time, mode }, ctx = {}) {
    const { stream, field } = this.requireSignal(signalId);
    if (!field) return null;
    const result = await stream.transition(field, time, mode, ctx.signal);
    return result == null ? null : { time: result };
  }
  timeSlot(params) {
    for (const stream of this.streams.values())
      if (stream.scopeId === params.scopeId) return findTimeSlot(stream.blocks, params);
    return null;
  }
  navigate(params, ctx = {}) {
    const { time } = params,
      next = (params.direction || params.mode) === 'next';
    let result = null;
    for (const id of this.scopeStreams(params, ctx)) {
      const a = this.streams.get(id)?.blocks;
      if (!a?.length) continue;
      const idx = next
        ? bound(a.length, (i) => a[i].time > time)
        : bound(a.length, (i) => a[i].time >= time) - 1;
      if (a[idx]) result = result == null ? a[idx].time : (next ? Math.min : Math.max)(result, a[idx].time);
    }
    return result == null ? null : { time: result };
  }
  inspect({ streamId, time, includeImage = true, previewSize }) {
    return this.requireStream(streamId).inspect(time, includeImage, previewSize);
  }
  readAnalysisSamples(query, ctx = {}) {
    const { stream, field } = this.requireSignal(query.signalId);
    return stream.analysisSamples(field, query, ctx.signal);
  }
  async viewport(trace, req, ctx = {}) {
    if (trace.signalId === '$tags') {
      const ids = this.scopeStreams({}, ctx);
      return {
        items: this.tags
          .filter((t) => visibleTag(t, ids) && (t.end > req.start || t.time >= req.start) && t.time < req.end)
          .map((t) => {
            const x = Math.max(0, Math.floor((t.time - req.t0) / req.dt));
            const x2 = t.time === t.end ? x : Math.min(req.width, Math.ceil((t.end - req.t0) / req.dt));
            return { x, x2, text: t.text, scope: t.scope, streamId: t.streamId, className: t.className };
          }),
      };
    }
    const ref = this.requireSignal(trace.signalId);
    if (ref.slices) return sliceViewport(ref.slices, req, ctx.signal);
    if (!ref.field) return ref.stream.filmstrip(trace, req, ctx.signal);
    return ref.stream.viewport(ref.field, req, ctx.signal);
  }
  ranges(scopeId, req, ctx = {}) {
    const ranges = [];
    const add = (from, to, what) => {
      const range = rangeRecord(from, to, what, req);
      if (range) ranges.push(range);
    };
    if (scopeId === this.tagScope) {
      const ids = this.scopeStreams({}, ctx);
      for (const t of this.tags) if (t.end > t.time && visibleTag(t, ids)) add(t.time, t.end, 0x10);
    } else {
      for (const s of this.streams.values()) {
        if (s.scopeId !== scopeId) continue;
        for (const [from, to] of s.uncertain) add(from, to, 2);
        return timeSlotRanges(s.blocks, req).concat(ranges);
      }
    }
    return ranges;
  }
  media({ streamId, time, action, end }) {
    const stream = this.requireStream(streamId);
    if (action === 'image' && stream.layout.kind === 'image') return stream.image(stream.frameAt(time));
    if (action === 'audio' && stream.layout.kind === 'audio') return stream.audio(time, end ?? stream.end);
    throw errorCode('Unsupported media operation', 'unsupportedFormat');
  }
  *samples(signalId, start = -Infinity, end = Infinity, options) {
    const { stream, field } = this.requireSignal(signalId);
    if (!field) return;
    const carry = stream.before(field, start, false);
    if (carry) yield carry;
    for (const batch of stream.batches(field, start, end, options)) yield* batch;
  }
  async statistics({ signalId, start = -Infinity, end = Infinity }, ctx = {}) {
    let count = 0,
      sum = 0,
      min = Infinity,
      max = -Infinity;
    for (const p of this.samples(signalId, start, end))
      if (p.time >= start) {
        count++;
        sum += p.value;
        min = Math.min(p.value, min);
        max = Math.max(p.value, max);
        if (count % 8192 === 0) {
          await turn();
          ctx.signal?.throwIfAborted();
        }
      }
    return count ? { count, min, max, mean: sum / count } : null;
  }
  async exportCapture(params = {}, ctx = {}) {
    ctx.signal?.throwIfAborted();
    await this.indexed;
    ctx.signal?.throwIfAborted();
    const measurements = params.measurementsOnly === true;
    const selected = measurements && params.signalIds ? new Set(params.signalIds) : null;
    const start = measurements ? (params.start ?? -Infinity) : -Infinity;
    const end = measurements ? (params.end ?? Infinity) : Infinity;
    const ids = measurements ? this.scopeStreams(params, ctx) : new Set(params.streamIds ??
      this.descriptor.descriptors.filter((d) => d.recording).map((d) => d.name));
    if (!measurements) {
      for (const id of ids) {
        if (!this.streams.has(id))
          throw errorCode(id + ': ' + (this.errors.get(id)?.message || 'Unknown recording stream'), 'readFailed');
      }
      const tagError = this.tagErrors.find((err) => visibleTag(err, ids));
      if (tagError) throw errorCode(tagError.message, 'readFailed');
    }
    const catalogue = this.catalogue(ctx);
    const tags = measurements ? [] : this.tags.filter((t) => visibleTag(t, ids));
    const range = this.fit({ streamIds: [...ids] });
    const streams = [];
    for (const s of this.streams.values()) {
      if (!ids.has(s.id)) continue;
      const signals = [];
      for (const sig of catalogue.signals) {
        if (sig.streamId !== s.id || (selected && !selected.has(sig.id))) continue;
        if (!measurements && sig.infoOnly)
          signals.push({ ...sig, samples: this.fields.get(sig.id).slices });
        if (sig.graphType !== 1) continue;
        const rows = [];
        const field = this.fields.get(sig.id).field;
        const labels = field.className && s.layout.classes.get(field.className);
        for (const batch of s.batches(field, start, end, {
          includeRaw: true, includeEnd: measurements, includeTimeslot: true,
        })) {
          for (const row of batch) {
            if (labels) {
              const raw = row.rawValue ?? row.value;
              row.display = String(raw) + ' (' + (labels.get(String(raw)) ?? '?') + ')';
            } else if (typeof row.rawValue === 'string' && field.scale === 1 && field.offset === 0)
              row.display = row.rawValue;
            rows.push(row);
          }
          await turn();
          ctx.signal?.throwIfAborted();
        }
        signals.push({ ...sig, samples: rows });
      }
      const blocks = [];
      if (measurements && !signals.length) continue;
      for (const b of measurements ? [] : s.blocks) {
        blocks.push(s.exportBlock(b));
        await turn();
        ctx.signal?.throwIfAborted();
      }
      streams.push({
        id: s.id,
        label: s.id,
        kind: s.layout.kind,
        ...(!measurements && { sdsMetadata: s.metadata, sdsView: s.descriptor.view }),
        signals,
        blocks,
        quality: measurements ? [] : s.uncertain.map(([time, end]) => ({ time, end, what: 2 })),
      });
    }
    return {
      label: this.descriptor.label,
      unit: 'ns',
      start: Number.isFinite(start) ? start : (range?.start ?? 0),
      end: Number.isFinite(end) ? end : (range?.end ?? 0),
      catalogue,
      streams,
      tags,
    };
  }
  async exportCsv({ signalIds, start = -Infinity, end = Infinity, separator = ',' }, ctx = {}) {
    const quote = (v) => '"' + String(v).replaceAll('"', '""') + '"';
    const rows = [['Wall clock (ns)', 'Signal', 'Value', 'Timeslot'].join(separator)];
    ctx.signal?.throwIfAborted();
    for (const id of signalIds || [...this.fields.keys()]) {
      for (const p of this.samples(id, start, end, { includeEnd: true, includeTimeslot: true }))
        if (p.time >= start) {
          rows.push([p.time, quote(id), p.value, p.timeslot].join(separator));
          if (rows.length % 8192 === 0) {
            await turn();
            ctx.signal?.throwIfAborted();
          }
        }
      await turn();
      ctx.signal?.throwIfAborted();
    }
    return rows.join('\n') + '\n';
  }
  close() {
    this.closed = true;
    this.indexLifetime.abort();
    clearTimeout(this.timer);
    for (const s of this.pending.values()) s.close();
    for (const watcher of this.watchers) watcher.close();
    for (const stream of this.streams.values()) stream.close();
    this.sessions.clear();
  }
  dispose() {
    this.close();
  }
}

async function openRecording(options, host = {}, progressive = false) {
  const recording = new SdsRecording(options, await resolveInput(options), host);
  try {
    return await recording.open(progressive);
  } catch (err) {
    recording.close();
    throw err;
  }
}
async function openSource(options, host = {}) {
  const recording = await openRecording(options, host, !options?.waitForIndex);
  const { LiveSource } = require('./live');
  return new LiveSource(
    recording,
    () => openRecording(recording.descriptor.reloadInput || options, host),
    host,
  );
}
module.exports = { openRecording, openSource, listRecordings };
