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
const path = require('node:path'),
  fs = require('node:fs/promises'),
  os = require('node:os');
const { openRecording } = require('../../sds-backend');
const { RecordingSnapshot } = require('../recording');
const { analysisViewport } = require('../analysis');
const { GraphEncoderRegistry, validateTrace, registeredCatalogue, catalogueForSelection } = require('../protocol');
const { decodeBlock } = require('../../../../packages/viewer-ui');
const { presentations, registerView } = require('../../../../packages/viewer-ui/analysis-views');

async function readGraph(recording, cat, inputs, graphType, raster, at) {
  const signals = new Map(cat.signals.map((s) => [s.id, s]));
  const trace = {
    signalId: inputs[0],
    graphType,
    traceId: 1,
    height: 70,
    analysis: { inputs, spacing: 16, at },
  };
  validateTrace(trace, signals.get(trace.signalId), signals, cat);
  const req = {
    sessionId: 1,
    requestId: 2,
    viewportRevision: 1,
    rangeScopeIds: [],
    traces: [trace],
    ...raster,
  };
  const data = await analysisViewport(recording, trace, req, signals, cat.unit, {
    signal: new AbortController().signal,
  });
  const bytes = new GraphEncoderRegistry().encode(req, trace, 1, data);
  return decodeBlock(
    bytes.buffer,
    req,
    new Map(registeredCatalogue(cat).graphTypes.map((g) => [g.handle, g.name])),
  );
}

test('SDS gyro and offline report preserve the same aligned tuples, cursor and 16 Hz component', async (t) => {
  const recording = await openRecording({
    path: path.join(__dirname, '../../../gyroscope/Gyroscope.0.sds'),
  });
  t.after(() => recording.close());
  const cat = recording.catalogue(),
    ids = cat.signals.map((s) => s.id);
  assert.equal(cat.streams[0].blockCount, 96);
  const views = [...presentations(cat).values()];
  const vector = views.find((v) => v.view === 'gyro-vector');
  assert.deepEqual(cat.streams[0].vector3D, { inputs: ids, label: '3D angular velocity' });
  assert.deepEqual(vector.inputs, ids);
  assert.equal(views.filter((v) => v.view === 'spectrogram').length, 3);
  const [{ vector3D, ...stream }] = cat.streams;
  const withoutDeclaration = { ...cat, streams: [stream] };
  assert.deepEqual([...presentations(withoutDeclaration).values()].map(view => view.view),
    ['spectrogram', 'spectrogram', 'spectrogram']);
  const focused = { id: vector.id, inputs: vector.inputs };
  assert.deepEqual([...presentations(catalogueForSelection(cat, ids), assert.fail, focused).values()], [vector]);
  assert.equal(presentations(withoutDeclaration, assert.fail, focused).size, 0);
  const assigned = catalogueForSelection(cat, ids.slice(0, 2));
  assert.equal(assigned.streams[0].vector3D, undefined);
  assert.equal(presentations(assigned, assert.fail, focused).size, 0);
  const raster = { t0: 2e9, width: 128, dt: 1e7 };
  const report = new RecordingSnapshot(await recording.exportCapture());
  assert.deepEqual(report.catalogue.streams[0].vector3D, vector3D);
  await assert.rejects(readGraph(recording, cat, [ids[1], ids[0], ids[2]], 6, raster), /source declaration/);
  await assert.rejects(readGraph(recording, withoutDeclaration, ids, 6, raster), /source declaration/);
  const responses = [];
  for (const [reader, catalogue] of [[recording, cat], [report, report.catalogue]]) {
    const vectors = await readGraph(reader, catalogue, ids, 6, raster, 3e9);
    assert.equal(vectors.items.length, 8);
    for (const { x, time } of vectors.items)
      assert.equal(x, Math.floor((time - raster.t0) / raster.dt));
    assert.ok(vectors.items.some(p => p.time !== raster.t0 + p.x * raster.dt));
    assert.equal(vectors.cursorSample.time, 3e9);
    assert.ok(Math.abs(vectors.cursorSample.values[0] - 60) < 0.001);
    const spectrum = await readGraph(reader, catalogue, [ids[0]], 5, raster);
    assert.deepEqual([spectrum.rate, spectrum.bins], [256, 65]);
    assert.ok(spectrum.pixels[8] > spectrum.pixels[12] + 25, '16 Hz band rises above neighboring quiet bins');
    responses.push([vectors.items, vectors.cursorSample, spectrum.pixels]);
  }
  assert.deepEqual(...responses);
  const defaultClock = await readGraph(recording, { ...cat, unit: undefined }, [ids[0]], 5, raster);
  assert.equal(defaultClock.rate, 256);
  assert.deepEqual(defaultClock.pixels, responses[0][2]);
});

test('audio PCM and video frame brightness use the same temporal frequency axis online and offline', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sds-spectrum-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, 'test.sdsio.yml'), 'sdsio: {streams: [{name: Audio}, {name: Video}]}');
  for (const [name, layout, size] of [
    ['Audio', 'audio: {format: pcm, bit-depth: 16, channels: 1}', 2],
    ['Video', 'image: {pixel_format: RAW8, width: 1, height: 1, stride_bytes: 1}', 1],
  ]) {
    await fs.writeFile(
      path.join(dir, name + '.sds.yml'),
      'sds: {name: ' + name + ', tick-frequency: 64, sample-frequency: 64, content: [{' + layout + '}]}',
    );
    const bytes = Buffer.alloc(8 + 256 * size);
    bytes.writeUInt32LE(256 * size, 4);
    for (let i = 0; i < 256; i++) {
      const value = Math.round(100 * Math.sin((2 * Math.PI * i) / 8));
      if (size === 2) bytes.writeInt16LE(value, 8 + i * 2);
      else bytes[8 + i] = 128 + value;
    }
    await fs.writeFile(path.join(dir, name + '.0.sds'), bytes);
  }
  const source = await openRecording({ path: path.join(dir, 'test.sdsio.yml'), label: '0' });
  t.after(() => source.close());
  const cat = source.catalogue(),
    report = new RecordingSnapshot(await source.exportCapture());
  for (const sig of cat.signals) {
    const args = [cat, [sig.id], 5, { t0: 1.5e9, width: 8, dt: 1e8 }];
    const live = await readGraph(source, ...args),
      offline = await readGraph(report, ...args);
    assert.equal(live.rate, 64);
    assert.deepEqual(live.pixels, offline.pixels);
    assert.ok(live.pixels[16] > live.pixels[20] + 50); // 8 Hz at 0.5 Hz per bin.
  }
});

test('analysis requests are limited to assigned inputs and cannot substitute another signal', () => {
  const a = { id: 'a', graphType: 1, analysis: { kind: 'scalar' } },
    allowed = new Map([['a', a]]);
  const t = { signalId: 'a', height: 80, graphType: 7, analysis: { inputs: ['a', 'hidden'], spacing: 32 } };
  assert.throws(() => validateTrace(t, a, allowed), /inputs/);
  assert.throws(
    () => validateTrace({ ...t, graphType: 6, analysis: { inputs: ['a'], spacing: 32 } }, a, allowed),
    /three/,
  );
});

test('a spectral gap is transparent and an entirely missing window has no raster', async () => {
  const signal = { id: 'a', analysis: { kind: 'scalar', sampleRate: 8 } };
  const samples = Array.from({ length: 80 }, (_, i) => ({ time: i / 8, value: 1 })).filter(
    (s) => s.time < 3 || s.time >= 7,
  );
  const reader = {
    readAnalysisSamples: ({ start, end, limit }) =>
      samples.filter((s) => start <= s.time && s.time < end).slice(0, limit),
  };
  const trace = { signalId: 'a', graphType: 5, height: 4, analysis: { inputs: ['a'], spacing: 8 } };
  const spectrum = (raster) => analysisViewport(reader, trace, raster, new Map([['a', signal]]), 's', {});
  const result = await spectrum({ t0: 1, width: 8, dt: 1 });
  assert.equal(result.pixels[0], 255);
  assert.ok(result.pixels.slice(3 * result.bins, 5 * result.bins).every((value) => value === 0));
  const empty = await spectrum({ t0: 4, width: 2, dt: 1 });
  assert.deepEqual([empty.bins, empty.columns, empty.pixels.length], [0, 0, 0]);
});

test('custom cross-stream views keep their chosen inputs when opened alone and can be removed', () => {
  const cat = {
    streams: [{ id: 's' }, { id: 't' }],
    signals: ['a', 'b', 'metadata'].map((id, i) => ({
      id,
      streamId: i === 0 ? 's' : 't',
      analysis: { kind: 'scalar' },
    })),
  };
  const def = {
    id: 'test.cross-stream',
    label: 'Cross-stream',
    version: 1,
    placement: 'signal',
    match: ({ signal, allSignals }) =>
      signal.id === 'a' && allSignals.length === 3 ? ['a', 'b'] : undefined,
    draw() {},
  };
  const registration = registerView(def);
  try {
    assert.throws(() => registerView(def), /Duplicate/);
    const row = [...presentations(cat).values()].find((view) => view.view === def.id);
    const restricted = { ...cat, signals: cat.signals.slice(0, 2) };
    const focused = presentations(restricted, assert.fail, { id: row.id, inputs: row.inputs });
    assert.deepEqual([...focused.values()], [row]);
  } finally {
    registration.dispose();
  }
  assert.ok(![...presentations(cat).values()].some((view) => view.view === def.id));
});
