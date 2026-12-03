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

const test = require('node:test'),
  assert = require('node:assert/strict');
const fs = require('node:fs/promises'),
  os = require('node:os'),
  path = require('node:path');
const { openSource } = require('..');
const { RecordingSnapshot } = require('../../viewer-backend/recording');
const { catalogueForSelection } = require('../../viewer-backend/protocol');
const { pcmWave } = require('../../viewer-backend/pcm');
const { attach } = require('../../../integrations/viewer-report/offline-worker');

function block(time, ...values) {
  const buf = Buffer.alloc(8 + values.length);
  buf.writeUInt32LE(time);
  buf.writeUInt32LE(values.length, 4);
  buf.set(values, 8);
  return buf;
}
function uint64Block(time, ...values) {
  const bytes = Buffer.alloc(values.length * 8);
  values.forEach((value, i) => bytes.writeBigUInt64LE(BigInt(value), i * 8));
  return block(time, ...bytes);
}
async function sensor(dir, label, blocks, unit, metadata) {
  const file = path.join(dir, label + '.' + label + '.sds');
  await fs.writeFile(file, Buffer.concat(blocks));
  await fs.writeFile(
    path.join(dir, label + '.sds.yml'),
    metadata ?? ('sds: {name: sensor, content: [{value: level, type: uint8_t, unit: ' + unit + '}]}'),
  );
  return {
    adapterPath: require.resolve('../../sds-backend'),
    sourceOptions: { path: file },
    signalId: JSON.stringify([label, 'content', 'level']),
    displayName: label,
  };
}

test('separate recording clocks, annotated ranges, common scale, export and isolated selection', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sds-overlay-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const first = await sensor(dir, 'baseline', [block(100, 30), block(102, 40)], 'V');
  const second = await sensor(dir, 'trial', [block(300, 2), block(301, 4), block(300, 6)], 'V');
  first.anchor = 2e6;
  second.anchor = 1e6;
  const comparison = await openSource({ sources: [first, second] });
  t.after(() => comparison.dispose());
  const cat = await comparison.catalogue({ sessionId: 1 });
  assert.deepEqual(cat.range, { start: -2e6, end: 0 });
  assert.deepEqual(
    cat.signals.map((s) => s.label),
    ['baseline', 'trial'],
  );
  assert.ok(cat.streams[0].sharedYScale);
  assert.deepEqual(cat.rangeScopes.map(({ infoLane }) => infoLane?.label),
    ['Info · baseline', 'Info · trial']);
  const traces = cat.signals.map((s) => ({ signalId: s.id, graphType: 1, scale: { mode: 'auto' } }));
  const req = { t0: -2e6, start: -2e6, end: 1e6, width: 3, dt: 1e6, traces };
  const reader = await comparison.snapshot(req);
  const views = await Promise.all(traces.map((trace) => reader.viewport(trace)));
  assert.deepEqual(
    views.map((v) => [v.yMin, v.yMax]),
    [
      [2, 40],
      [2, 40],
    ],
  );
  assert.deepEqual(
    views.map((v) => v.points.map((p) => [p.x, p.next])),
    [
      [
        [0, 30],
        [2, 40],
      ],
      [
        [1, 2],
        [2, 6],
      ],
    ],
  );
  const scope = cat.signals[1].rangeScopeIds[0];
  const expectedRanges = [
    { x1: 1, x2: 1, what: 0x17 }, { x1: 2, x2: 2, what: 0x17 }, { x1: 2, x2: 2, what: 2 },
  ];
  assert.deepEqual(await reader.ranges(scope), expectedRanges);
  await reader.release();
  const solo = await comparison.viewport(traces[0], { ...req, traces: [traces[0]] });
  assert.deepEqual([solo.yMin, solo.yMax], [30, 40]);
  const value = await comparison.cursor({ signalId: traces[1].signalId, time: 0 });
  assert.equal(value.value, 6);
  assert.equal(value.sourceTime, 1e6);
  assert.equal(value.time, 0);
  assert.equal(value.sourceId, cat.signals[1].sourceId);
  assert.deepEqual((await comparison.inspect({ streamId: 'comparison', time: -1e6 })).header, {
    baseline: 30,
    trial: 2,
  });
  assert.equal((await comparison.navigate({ time: -1e6, mode: 'next' })).time, 0);
  assert.equal(
    (await comparison.transition({ signalId: traces[0].signalId, time: 0, mode: 'previous' })).time,
    -2e6,
  );
  await comparison.saveSelection(
    { streamId: 'comparison', fieldName: 'baseline', visible: false },
    { sessionId: 1 },
  );
  assert.equal((await comparison.catalogue({ sessionId: 1 })).signals[0].hidden, true);
  assert.equal((await comparison.catalogue({ sessionId: 2 })).signals[0].hidden, false);
  const report = await comparison.exportCapture({ start: 0, end: 0, width: 1 }, { sessionId: 1 });
  assert.ok(report.catalogue.signals[0].hidden);
  const offline = new RecordingSnapshot(report);
  assert.deepEqual(offline.catalogue.rangeScopes, cat.rangeScopes);
  assert.deepEqual(offline.ranges(scope, req), expectedRanges);
  assert.deepEqual(offline.ranges(cat.signals[0].rangeScopeIds[0], req),
    [{ x1: 0, x2: 0, what: 0x17 }, { x1: 2, x2: 2, what: 0x17 }]);
  assert.deepEqual(
    report.streams[0].blocks.map((b) => b.header),
    [
      { baseline: 30, trial: '' },
      { baseline: 30, trial: 2 },
      { baseline: 40, trial: 6 },
    ],
  );
  assert.deepEqual(
    report.streams[0].signals[0].samples.map((s) => s.time),
    [-2e6, 0],
  );
  assert.equal(report.streams[0].quality[0].rangeScopeId, scope);
  const data = await comparison.exportCapture({
    measurementsOnly: true,
    signalIds: [traces[1].signalId],
    start: 0,
    end: 0,
  });
  assert.deepEqual(
    data.streams[0].signals.map((f) => f.id),
    [traces[1].signalId],
  );
  assert.deepEqual(
    data.streams[0].signals[0].samples.map((p) => [p.time, p.sourceTime, p.value, p.timeslot]),
    [
      [0, 1e6, 4, 301],
      [0, 1e6, 6, 300],
    ],
  );
  assert.deepEqual(data.streams[0].blocks, []);
  assert.deepEqual(data.streams[0].quality, []);
  assert.match(await comparison.exportCsv({ signalIds: [traces[0].signalId] }), /baseline/);
  const incompatible = await sensor(dir, 'current', [block(110, 3)], 'mA');
  await assert.rejects(openSource({ sources: [first, incompatible] }), /same value unit/);
  const source = comparison.parts[0].source;
  const recorded = source.catalogue();
  const capability = t.mock.method(source, 'catalogue', () => ({ ...recorded, capabilities: ['cursor'] }));
  assert.ok(!(await comparison.catalogue()).capabilities.includes('exportCapture'));
  await assert.rejects(comparison.exportCapture(), { code: 'unsupportedFormat', message: /baseline/ });
  capability.mock.mockImplementation(() => ({ ...recorded, signals: [] }));
  await assert.rejects(comparison.exportCapture(), { code: 'readFailed', message: /baseline/ });
});

test('comparison exports align source tags and retain their provenance and original slot ticks', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sds-comparison-tags-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const first = await sensor(dir, 'first', [block(100, 30)], 'V');
  const second = await sensor(dir, 'second', [block(300, 40)], 'V');
  await fs.writeFile(path.join(dir, 'first.first.sds-tag.yml'),
    'sds-tag: {tags: [{timeslot: 103, end-timeslot: 104, value: word}]}');
  const comparison = await openSource({ sources: [
    { ...first, anchor: 1e6 }, { ...first, anchor: 1e6, displayName: 'Repeated first' }, second,
  ] });
  t.after(() => comparison.dispose());
  const capture = await comparison.exportCapture();
  assert.deepEqual(capture.tags.map(({ time, end, text, streamId, sourceStreamId, sourceLabel }) =>
    [time, end, text, streamId, sourceStreamId, sourceLabel]), [[2e6, 3e6, 'word', 'comparison', 'first', 'first']]);
  assert.equal(capture.end, 3e6);
  assert.ok(capture.catalogue.signals.some(s => s.id === '$tags'));
  const snapshot = new RecordingSnapshot(capture);
  const req = { start: -1e6, end: 4e6, t0: -1e6, dt: 1e6, width: 5 };
  const tags = await snapshot.viewport({ signalId: '$tags', graphType: 2 }, req);
  assert.deepEqual(tags.items.map(({ x, x2, text }) => [x, x2, text]), [[3, 4, 'word']]);
  const [scopeId] = capture.streams[0].signals[0].rangeScopeIds;
  assert.deepEqual(capture.streams[0].timeSlotsByScope[scopeId],
    [{ time: -1e6, end: -1e6, timeslot: 100 }]);
});

test('comparison and report look up exact slots on each input clock', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sds-comparison-slots-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const input = await sensor(dir, 'signal', [block(100, 1, 2), block(105, 3), block(110)], 'V',
    'sds: {name: sensor, sample-frequency: 1000, content: [{value: level, type: uint8_t, unit: V}]}');
  const comparison = await openSource({ sources: [{ ...input, anchor: 1.5e6 }, { ...input, anchor: -2e6 }] });
  t.after(() => comparison.dispose());
  const catalogue = await comparison.catalogue();
  const [a, b] = catalogue.signals.map(signal => signal.rangeScopeIds[0]);
  assert.notEqual(a, b);
  const report = new RecordingSnapshot(await comparison.exportCapture());
  for (const cat of [catalogue, report.catalogue]) assert.ok(cat.capabilities.includes('timeSlot'));
  for (const source of [comparison, report]) {
    const lookup = (scopeId, mode, time, pixel) => source.timeSlot({ scopeId, mode, time, ...pixel });
    assert.deepEqual(await lookup(a, 'at', -1e6), { time: -1.5e6, end: 0.5e6 });
    assert.equal(await lookup(b, 'at', -1e6), null);
    assert.deepEqual(await lookup(a, 'at', 3.75e6), { time: 3.5e6, end: 4.5e6 });
    assert.deepEqual(await lookup(b, 'at', 3.75e6), { time: 2e6, end: 4e6 });
    assert.deepEqual(await lookup(a, 'next', 3.5e6), { time: 8.5e6, end: 8.5e6 });
    assert.deepEqual(await lookup(b, 'previous', 7e6), { time: 2e6, end: 4e6 });
    assert.deepEqual(await lookup(a, 'at', 8.4e6, { start: 8.25e6, end: 8.75e6 }),
      { time: 8.5e6, end: 8.5e6 });
    assert.equal(await lookup(b, 'at', 8.4e6, { start: 8.25e6, end: 8.75e6 }), null);
  }
});

test('each comparison InfoLane carries its own aligned words in live and offline views', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sds-comparison-words-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const input = await sensor(dir, 'Mic', [block(100, 0, 0, 1, 0, 2, 0, 0, 0)], '',
    'sds: {name: Mic, sample-frequency: 1000, content: [{audio: {format: pcm, bit-depth: 16, channels: 1}}]}');
  input.signalId = JSON.stringify(['Mic', 'content', 'Channel 1']);
  const vocabulary = path.join(dir, 'tts-model-vocab', 'voice', 'hello');
  await fs.mkdir(vocabulary, { recursive: true });
  const clip = pcmWave({ channels: 1, bitDepth: 16, sampleRate: 1000 }, 4);
  clip.set([1, 0, 2, 0], 44);
  await Promise.all([
    fs.writeFile(path.join(vocabulary, 'voice_nohash_0.wav'), clip),
    fs.writeFile(path.join(dir, 'data.sdsio.yml'), 'sdsio: {streams: [{name: Mic}]}'),
    fs.writeFile(path.join(dir, 'sessions.tsv'), 'sds\tvoice\tprompt_order\tsilence_ms\nMic.Mic.sds\tvoice\thello\t1\n'),
  ]);
  const comparison = await openSource({ sources: [{ ...input, anchor: 1e6 }, { ...input, anchor: -2e6 }] });
  t.after(() => comparison.dispose());
  const cat = await comparison.catalogue();
  const channels = cat.signals.filter(s => !s.infoOnly);
  const words = cat.rangeScopes.map(scope => cat.signals.find(s => s.id === scope.infoLane.signalIds[0]));
  assert.ok(words.every(s => s.infoOnly && s.graphType === 3));
  assert.notEqual(words[0].id, words[1].id);
  assert.deepEqual(cat.streams[0].fields.map(f => f.signalId), channels.map(s => s.id));
  assert.deepEqual(cat.tree[0].children.map(f => f.signalId), channels.map(s => s.id));
  const assigned = catalogueForSelection(cat, new Set([channels[1].id]));
  assert.deepEqual(assigned.signals.map(s => s.id), [channels[1].id, words[1].id]);
  assert.deepEqual(assigned.rangeScopes, [cat.rangeScopes[1]]);

  const capture = await comparison.exportCapture();
  const offline = new RecordingSnapshot(capture);
  const traces = cat.signals.map(({ id, graphType }) => ({
    signalId: id, graphType, ...(graphType === 1 && { scale: { mode: 'auto' } }),
  }));
  const req = { start: 0, end: 6e6, t0: 0, dt: 1e6, width: 6, traces };
  for (const source of [comparison, offline]) {
    for (const [i, word] of words.entries()) {
      const trace = traces.find(t => t.signalId === word.id);
      assert.deepEqual((await source.viewport(trace, req)).items, [{ x: i * 3, x2: i * 3 + 2, text: 'hello' }]);
    }
    const wave = await source.viewport(traces[0], req);
    assert.deepEqual([wave.yMin, wave.yMax], [0, 2]);
    assert.deepEqual(Object.keys((await source.inspect({ streamId: 'comparison', time: 3e6 })).header), ['Mic', 'Mic (2)']);
  }
  const annotations = capture.streams[0].signals.filter(s => s.infoOnly);
  assert.deepEqual(annotations.map(s => s.samples.map(r => [r.time, r.end, r.sourceTime])),
    [[[0, 2e6, 1e6]], [[3e6, 5e6, 1e6]]]);
});

test('an empty comparison input advertises time slots without declaring a lane', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sds-empty-comparison-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const recorded = await sensor(dir, 'recorded', [block(100, 30)], 'V');
  const empty = await sensor(dir, 'empty', [], 'V');
  const comparison = await openSource({ sources: [recorded, { ...empty, anchor: 0 }] });
  t.after(() => comparison.dispose());

  const { rangeScopes } = await comparison.catalogue();
  assert.deepEqual(rangeScopes.map(scope => [scope.blockTimeSlots, scope.infoLane?.label]),
    [[true, 'Info · recorded'], [true, undefined]]);
  const capture = await comparison.exportCapture();
  const offline = new RecordingSnapshot(capture);
  assert.deepEqual(offline.catalogue.rangeScopes, rangeScopes);
  const request = { start: 0, end: 1, t0: 0, dt: 1, width: 1, traces: [], includeTimeSlots: true };
  assert.deepEqual(await comparison.ranges(rangeScopes[1].id, request), []);
  assert.deepEqual(offline.ranges(rangeScopes[1].id, request), []);
});

test('comparison inspection follows each assigned signal between source blocks, live and in HTML', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sds-inspection-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const exactValue = 9007199254740993n;
  const firstBlocks = [uint64Block(10, 1, 9), uint64Block(14, 3), uint64Block(14, 4), uint64Block(19, exactValue)];
  const first = await sensor(dir, 'A', firstBlocks, 'V', [
    'sds:', '  name: sensor', '  sample-frequency: 1000',
    '  classes: [{class: state, values: {1: low, 9: high, 4: tied}}]',
    '  content: [{value: level, type: uint64_t, unit: V, class: state}]',
  ].join('\n'));
  const second = await sensor(dir, 'B', [block(20, 6), block(26, 8)], 'V',
    'sds: {name: sensor, content: [{value: level, type: uint8_t, unit: V, scale: 0.5}]}');
  first.anchor = 1e6;
  second.anchor = -2e6;
  const comparison = await openSource({ sources: [first, second, first] });
  t.after(() => comparison.dispose());
  await comparison.saveSelection({ streamId: 'comparison', fieldName: 'A (2)', visible: false });
  const cat = await comparison.catalogue();
  const capture = await comparison.exportCapture();
  assert.equal(cat.streams[0].inspectionMode, 'latestPerSignal');
  assert.equal(capture.catalogue.streams[0].inspectionMode, 'latestPerSignal');
  assert.equal(capture.streams[0].inspectionMode, 'latestPerSignal');
  const [a, b, repeated] = cat.signals;
  assert.ok(repeated.hidden);
  assert.equal(repeated.sourceId, a.sourceId);
  assert.notEqual(repeated.id, a.id);

  const oldCapture = structuredClone(capture);
  delete oldCapture.catalogue.streams[0].inspectionMode;
  delete oldCapture.streams[0].inspectionMode;
  const latest = new RecordingSnapshot(capture);
  const legacy = new RecordingSnapshot(oldCapture);
  const inspect = async (time) => {
    const params = { streamId: 'comparison', time };
    const live = await comparison.inspect(params);
    assert.deepEqual(latest.inspect(params), live);
    assert.deepEqual(legacy.inspect(params), live);
    return live;
  };
  assert.equal(await inspect(-1e6 - 1), null);
  const early = await inspect(0.5e6);
  assert.deepEqual(early.header, { A: '9 (high)', B: '', 'A (2)': '9 (high)' });
  assert.equal(early.time, 0);
  assert.deepEqual(early.sourceSamples.map(s => s.comparisonSignalId), [a.id, repeated.id]);
  assert.equal((await inspect(2.5e6)).time, 2e6);
  const tied = await inspect(3e6);
  assert.deepEqual(tied.header, { A: '4 (tied)', B: 3, 'A (2)': '4 (tied)' });
  assert.equal(tied.end, 3e6);
  assert.equal(tied.size, null);
  assert.deepEqual(tied.records, []);
  for (const [i, input] of [a, b, repeated].entries()) {
    const sample = tied.sourceSamples[i];
    assert.deepEqual(
      [sample.comparisonSignalId, sample.sourceId, sample.sourceStreamId, sample.sourceSignalId,
        sample.sourceAnchor, sample.sourceTime, sample.time, sample.value, sample.unit],
      [input.id, input.sourceId, input.sourceStreamId, input.sourceSignalId, input.sourceAnchor,
        i === 1 ? 0 : 4e6, i === 1 ? 2e6 : 3e6, i === 1 ? 3 : 4, 'V'],
    );
  }
  assert.equal(tied.sourceSamples[1].rawValue, 6);
  const final = await inspect(8e6);
  assert.equal(final.sourceSamples[0].rawValue, exactValue.toString());
  assert.equal(final.header.A, exactValue + ' (?)');
  for (const [mode, time, expectedTime] of [['next', -0.5e6, 2e6], ['previous', 0.5e6, -1e6]]) {
    const params = { streamIds: ['comparison'], time, mode };
    assert.equal((await comparison.navigate(params)).time, expectedTime);
    assert.equal(latest.navigate(params).time, expectedTime);
  }

  const messages = [];
  const scope = { postMessage: (message) => messages.push(message) };
  attach(scope);
  const send = (data) => scope.onmessage({ data });
  await send({ type: 'init', capture: oldCapture });
  await send({ type: 'register', version: '1.0' });
  await send({ type: 'call', sessionId: messages[0].sessionId, requestId: 1, method: 'inspect',
    params: { streamId: 'comparison', time: 0.5e6 } });
  assert.deepEqual(messages.at(-1).result, early);

  // The catalogue can supply an input's provenance for a compact sample table.
  delete oldCapture.streams[0].signals[1].sourceAnchor;
  assert.deepEqual(new RecordingSnapshot(oldCapture).inspect({ streamId: 'comparison', time: 0.5e6 }), early);
  // A stream with only some provenance still uses ordinary block inspection.
  delete oldCapture.catalogue.signals[1].sourceAnchor;
  assert.equal(new RecordingSnapshot(oldCapture).inspect({ streamId: 'comparison', time: 0.5e6 }).time, -1e6);
});

test('filtered ULINKplus inspection round-trips alongside the individual acquisitions', async (t) => {
  const start = 1234000;
  const samples = [
    { time: start, current: 1, voltage: 5 },
    { time: start + 1, current: 10, collectorNote: 'peak' },
    { time: start + 2, current: 1 },
  ];
  const input = (name, anchor) => ({
    adapterPath: require.resolve('../../analyzer-backends'),
    sourceOptions: { kind: 'ulinkplus', sourceId: name, samples, filterHz: 5000 },
    signalId: 'current', displayName: name, anchor,
  });
  const comparison = await openSource({ sources: [input('zeroed', start + 200), input('reference', start + 120)] });
  t.after(() => comparison.dispose());
  comparison.parts[0].source.calibrate({ time: start });
  const capture = await comparison.exportCapture();
  const offline = new RecordingSnapshot(capture);
  const exported = capture.streams[0].signals[0];
  assert.deepEqual(exported.samples.map(r => [r.time, r.sourceTime, r.rawValue, r.value]),
    [[-200, start, 1, 0], [-199, start + 1, 10, 9], [-198, start + 2, 1, 0]]);
  assert.deepEqual(exported.samples[1].original, samples[1]);
  assert.deepEqual(exported.inspectionSamples.map(r => [r.time, r.sourceTime, r.value]), [[-200, start, 3]]);
  assert.deepEqual(exported.inspectionSamples[0].original, { filterHz: 5000, rawSamples: 3, precision: 'live' });
  assert.equal(offline.cursor({ signalId: exported.id, time: -199 }).value, 9);
  const params = { streamId: 'comparison', time: -100 };
  const live = await comparison.inspect(params);
  assert.deepEqual(live.header, { zeroed: 3, reference: 4 });
  assert.deepEqual(offline.inspect(params), live);
  assert.deepEqual(live.sourceSamples.map(r => [r.sourceTime, r.time]), [[start, -200], [start, -120]]);
  for (const [mode, time, expected] of [['next', -200, -199], ['previous', -198, -199], ['next', -198, -120]]) {
    const request = { streamIds: ['comparison'], time, mode };
    assert.equal((await comparison.navigate(request)).time, expected);
    assert.equal(offline.navigate(request).time, expected);
  }

  const filteredOut = structuredClone(capture);
  filteredOut.streams[0].signals[0].inspectionSamples = [];
  const empty = new RecordingSnapshot(filteredOut).inspect(params);
  assert.deepEqual(empty.header, { zeroed: '', reference: 4 });
  assert.deepEqual(empty.sourceSamples, [live.sourceSamples[1]]);

  const source = comparison.parts[0].source;
  source.freeze();
  source.appendMeasurements({ samples: [{ time: start + 2, current: 7 }, { time: start + 3, current: 8 }] });
  assert.equal(source.navigate({ time: start + 2, direction: 'next' }), null);
  assert.deepEqual(source.navigate({ time: start + 4, direction: 'previous' }), { time: start + 2 });
  assert.equal(source.navigate({ streamIds: [], time: start, mode: 'next' }), null);
  source.resume();
  assert.deepEqual(source.navigate({ time: start + 2, direction: 'next' }), { time: start + 3 });
  assert.deepEqual(source.navigate({ time: start + 2, direction: 'previous' }), { time: start + 1 });
});
