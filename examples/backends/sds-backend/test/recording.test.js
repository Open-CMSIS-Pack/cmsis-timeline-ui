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
  path = require('node:path'),
  os = require('node:os');
const { parse } = require('yaml'),
  { inflateSync } = require('node:zlib');
const { openRecording, listRecordings } = require('..');
const { RecordingSnapshot } = require('../../viewer-backend/recording');
const { pcmWave } = require('../../viewer-backend/pcm');
const { catalogueForSelection, encodeXY, encodeRanges } = require('../../viewer-backend/protocol');
const { decodeBlock } = require('../../../../packages/viewer-ui');

function block(tick, bytes) {
  const header = Buffer.alloc(8);
  header.writeUInt32LE(tick);
  header.writeUInt32LE(bytes.length, 4);
  return Buffer.concat([header, Buffer.from(bytes)]);
}
async function fixture(t, descriptors, config, extras = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sds-view-owner-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = path.join(root, 'data.sdsio.yml');
  await fs.writeFile(
    project,
    config || 'sdsio:\n  streams:\n' + descriptors.map((d) => '    - name: ' + d.name).join('\n') + '\n',
  );
  for (const d of descriptors) {
    await fs.writeFile(path.join(root, d.name + '.demo.sds'), Buffer.concat(d.blocks));
    await fs.writeFile(path.join(root, d.name + '.sds.yml'), d.yml);
  }
  for (const [name, data] of Object.entries(extras)) {
    const file = path.join(root, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, data);
  }
  const recording = await openRecording({ path: project, label: 'demo' });
  t.after(() => recording.close());
  return { root, project, recording };
}
const scalarYml =
  'sds:\n  name: Body\n  classes:\n    - class: object\n      values: {2: car}\n  header:\n    - {value: status, type: uint8_t}\n  content:\n    - {value: class, type: int8_t, class: object}\n    - {value: distance, type: int16_t, scale: 0.5, offset: 1, unit: m}\n';
const fields = {
  name: 'Sensor',
  yml: scalarYml,
  blocks: [block(100, [3, 2, 6, 0, 7, 8, 0]), block(105, [9]), block(107, [1, 2, 4, 0])],
};
test('indexes per-block headers, variable record counts, sparse classes and empty content', async (t) => {
  const { recording: r } = await fixture(t, [fields]);
  const st = r.catalogue().streams[0],
    cls = st.fields.find((f) => f.name === 'class').signalId;
  assert.equal(st.blockCount, 3);
  assert.equal(r.inspect({ streamId: 'Sensor', time: -1 }), null);
  const d = r.inspect({ streamId: 'Sensor', time: 1e6 });
  assert.deepEqual(d.header, { status: 3 });
  assert.deepEqual(d.records, [
    { class: '2 (car)', distance: 4 },
    { class: '7 (?)', distance: 5 },
  ]);
  assert.equal(d.timeslot, 100);
  assert.deepEqual(r.inspect({ streamId: 'Sensor', time: 5e6 }).records, []);
  assert.equal(r.cursor({ signalId: cls, time: 1e6 }).value, 7);
  assert.equal(r.cursor({ signalId: cls, time: 5e6 }).display, '7 (?)');
  assert.equal(r.navigate({ streamIds: ['Sensor'], mode: 'next', time: 0 }).time, 5e6);
  assert.equal(r.navigate({ streamIds: ['Sensor'], mode: 'previous', time: 7e6 }).time, 5e6);
  const view = await r.viewport(
    { signalId: cls, graphType: 1 },
    { t0: 0, start: 0, end: 8e6, dt: 1e6, width: 8 },
  );
  assert.deepEqual(view.points, [
    { x: 0, min: 2, max: 7, next: 7 },
    { x: 7, min: 2, max: 2, next: 2 },
  ]);
  const capture = await r.exportCapture();
  assert.equal(capture.streams[0].blocks[0].records.length, 2);
  const distance = st.fields.find((f) => f.name === 'distance').signalId;
  assert.equal(r.cursor({ signalId: distance, time: 0 }).rawValue, 8);
  assert.equal(capture.streams[0].signals.find((s) => s.id === distance).samples[0].rawValue, 6);
  assert.equal(capture.streams[0].signals.find((s) => s.id === cls).samples[1].display, '7 (?)');
  t.mock.method(r.streams.get('Sensor'), 'inspectBlock', () => assert.fail('Unexpected inspection payload'));
  const values = await r.exportCapture({ measurementsOnly: true, signalIds: [cls], start: 0, end: 0 });
  assert.deepEqual(
    values.streams[0].signals.map((f) => f.id),
    [cls],
  );
  assert.deepEqual(
    values.streams[0].signals[0].samples.map((p) => [p.value, p.timeslot]),
    [[2, 100], [7, 100]],
  );
  assert.deepEqual(values.streams[0].blocks, []);
});

const audioWithGaps = {
  name: 'Mic',
  yml: 'sds: {name: Mic, sample-frequency: 1000, content: [{audio: {format: pcm, bit-depth: 16, channels: 1}}]}',
  blocks: [block(0, [5, 0, 7, 0]), block(6, []), block(6, [7, 0]), block(9, []), block(9, [])],
};

test('speech prompts share the audio Info lane in live and exported views', async t => {
  const silence = Buffer.alloc(4), parts = [silence];
  const extras = {
    'sessions.tsv': 'sds\tvoice\tprompt_order\tsilence_ms\nAudioIn.demo.sds\tvoice\tone two\t2\n',
  };
  for (const [word, samples] of [['one', [1, 0, 2, 0]], ['two', [3, 0, 4, 0]]]) {
    const clip = Buffer.from(samples);
    parts.push(clip, silence);
    const wav = pcmWave({ channels: 1, bitDepth: 16, sampleRate: 1000 }, clip.length);
    wav.set(clip, 44);
    extras[`tts-model-vocab/voice/${word}/voice_nohash_0.wav`] = wav;
  }
  const { recording } = await fixture(t, [fields, {
    name: 'AudioIn', yml: audioWithGaps.yml.replace('Mic', 'AudioIn'), blocks: [block(105, Buffer.concat(parts))],
  }], undefined, extras);
  const catalogue = recording.catalogue();
  const scope = catalogue.rangeScopes.find(s => s.streamId === 'AudioIn');
  const audio = catalogue.signals.find(sig => sig.streamId === 'AudioIn' && sig.graphType === 1);
  const words = catalogue.signals.find(sig => sig.infoOnly);
  assert.deepEqual(scope.infoLane.signalIds, [words.id]);
  assert.equal(words.graphType, 3);
  assert.ok(catalogue.graphTypes.some(type => type.handle === 3 && type.name === 'Slices'));
  assert.ok(!catalogue.tree.find(node => node.id === 'AudioIn').children.some(node => node.signalId === words.id));
  for (const assigned of [
    catalogueForSelection(catalogue, [audio.id]),
    catalogueForSelection(catalogue, [], new Set(['AudioIn'])),
  ]) assert.deepEqual(assigned.signals.map(sig => sig.id), [audio.id, words.id]);
  assert.ok(!catalogueForSelection(catalogue, [], new Set(['Sensor'])).signals.some(sig => sig.id === words.id));

  const selection = { streamIds: ['AudioIn'], signalIds: [audio.id] };
  const capture = await recording.exportCapture(selection);
  assert.deepEqual(capture.streams.map(s => s.id), ['AudioIn']);
  assert.deepEqual(capture.streams[0].signals.find(sig => sig.id === words.id).samples, [
    { time: 7e6, end: 9e6, display: 'one', kind: 'interval' },
    { time: 11e6, end: 13e6, display: 'two', kind: 'interval' },
  ]);
  const trace = { signalId: words.id, graphType: 3 };
  for (const source of [recording, new RecordingSnapshot(capture)]) {
    const req = { start: 8e6, end: 14e6, t0: 8e6, dt: 1e6, width: 6 };
    const { items } = await source.viewport(trace, req);
    assert.deepEqual(items.map(({ text, x, x2 }) => [text, x, x2]), [['one', 0, 1], ['two', 3, 5]]);
    assert.equal(await source.exportCsv({ signalIds: [audio.id, words.id] }), await source.exportCsv(selection));
  }
  const table = await recording.exportCapture({ ...selection, measurementsOnly: true, signalIds: [words.id, audio.id] });
  assert.deepEqual(table.streams[0].signals.map(sig => sig.id), [audio.id]);
});

test('SDS and offline workers agree on time-slot boxes and the last real audio sample', async (t) => {
  const { recording } = await fixture(t, [audioWithGaps]);
  const catalogue = recording.catalogue();
  const signal = catalogue.signals[0], [scope] = signal.rangeScopeIds;
  const lane = { id: 'timeslots:' + scope, label: 'Info', rangeTypes: [0x17] };
  assert.deepEqual(catalogue.rangeScopes.find(entry => entry.id === scope)?.infoLane, lane);
  const trace = { traceId: 1, graphType: 1, signalId: signal.id, scale: { mode: 'auto' } };
  const capture = await recording.exportCapture();
  assert.deepEqual(capture.streams[0].signals[0].samples.map(({ timeslot }) => timeslot), [0, 0, 6]);
  const snapshot = new RecordingSnapshot(capture);
  for (const source of [recording, snapshot]) {
    const csv = await source.exportCsv({ signalIds: [signal.id] });
    assert.match(csv, /^Wall clock \(ns\),Signal,Value,Timeslot\n/);
    assert.match(csv, /,5,0\n/);
    assert.match(csv, /,7,6\n/);
  }
  assert.deepEqual(snapshot.catalogue.rangeScopes.find(entry => entry.id === scope)?.infoLane, lane);
  const names = new Map([[1, 'xy']]);
  for (const source of [recording, snapshot]) {
    assert.deepEqual(source.ranges(scope, {t0:0, dt:1e6, width:10, start:0, end:10e6, includeTimeSlots:false}), []);
    const query = async (ms, width) => {
      const t0 = ms * 1e6, dt = 1e6;
      const req = { start: t0, end: t0 + dt * width, t0, dt, width, sessionId: 1, requestId: 1,
        viewportRevision: 1, rangeScopeIds: [scope], traces: [trace] };
      const values = await source.viewport(trace, req);
      const xy = decodeBlock(encodeXY(req, trace, 1, values).buffer, req, names);
      const ranges = decodeBlock(encodeRanges(req, scope, 1, source.ranges(scope, req)).buffer, req, names).ranges;
      return { x: xy.points.map((p) => p.x), continues: Boolean(xy.continuesRight),
        slots: ranges.map((r) => [r.x, r.end, r.what]) };
    };
    assert.deepEqual(await query(0, 10), { x: [0, 1, 6], continues: false,
      slots: [[0, 2, 0x17], [6, 6, 0x17], [6, 7, 0x17], [9, 9, 0x17]] });
    assert.deepEqual(await query(1, 5), { x: [-1, 0], continues: true, slots: [[0, 1, 0x17]] });
    assert.deepEqual(await query(3, 3), { x: [-1], continues: true, slots: [] });
    assert.deepEqual(await query(7, 4), { x: [], continues: false, slots: [[2, 2, 0x17]] });
    assert.equal(source.cursor({ signalId: signal.id, time: 10e6 }).time, 6e6);
  }
});

test('SDS and its report return exact slot bounds for hits and strict steps across gaps', async (t) => {
  const { recording } = await fixture(t, [audioWithGaps]);
  const snapshot = new RecordingSnapshot(await recording.exportCapture());
  const [scopeId] = recording.catalogue().signals[0].rangeScopeIds;
  const first = { time: 0, end: 2e6 }, second = { time: 6e6, end: 7e6 }, point = { time: 9e6, end: 9e6 };
  for (const source of [recording, snapshot]) {
    const query = (mode, time, pixel) => source.timeSlot({ scopeId, mode, time, ...pixel });
    assert.deepEqual(query('at', 1e6), first);
    assert.equal(query('at', first.end), null);
    assert.equal(query('at', -1), null);
    assert.deepEqual(query('at', point.time), point);
    assert.equal(query('at', point.end + 1), null);

    // The raster can cover an edge or a point even when the click time is in a gap.
    assert.deepEqual(query('at', 2.1e6, { start: 1.5e6, end: 2.5e6 }), first);
    assert.deepEqual(query('at', 5.8e6, { start: 5.5e6, end: 6.5e6 }), second);
    assert.deepEqual(query('at', 8.8e6, { start: 8.5e6, end: 9.5e6 }), point);
    assert.equal(query('at', 8.8e6, { start: 7e6, end: 9e6 }), null);

    assert.deepEqual(query('next', -1), first);
    assert.equal(query('previous', first.time), null);
    assert.deepEqual(query('next', first.time), second);
    assert.deepEqual(query('previous', second.time), first);
    assert.deepEqual(query('previous', point.time), second);
    assert.deepEqual(query('next', second.time), point);
    assert.equal(query('next', point.time), null);
    assert.deepEqual(query('previous', point.time + 1), point);
  }
});

test('assigning an SDS group exposes its InfoLane even when it has no scalar signals', async (t) => {
  const { recording } = await fixture(t, [fields, {
    name: 'Array',
    yml: 'sds: {name: Array, content: [{value: pixels, type: uint8_t, dim-x: 2}]}',
    blocks: [block(100, [1, 2])],
  }]);
  const assigned = catalogueForSelection(recording.catalogue(), [], new Set(['Array']));
  assert.deepEqual(assigned.signals, []);
  assert.deepEqual(assigned.rangeScopes.map(scope => [scope.streamId, scope.infoLane?.label]), [['Array', 'Info']]);
  assert.deepEqual(recording.ranges(assigned.rangeScopes[0].id, {
    traces: [], t0: 0, dt: 1e6, width: 1, start: 0, end: 1e6,
  }), [{ x1: 0, x2: 0, what: 0x17 }]);
});

test('the live SDS toolbar profile reaches assigned views and stays out of offline captures', async t => {
  const { openSource } = require('..');
  const { project } = await fixture(t, [fields]);
  const live = await openSource({ path: project, label: 'demo', waitForIndex: true });
  t.after(() => live.dispose());
  const catalogue = live.catalogue();
  const assigned = catalogueForSelection(catalogue, new Set([catalogue.signals[0].id]));
  assert.deepEqual(assigned.toolbar, { pauseUpdates: { enabled: true, visible: true } });
  assert.equal((await live.exportCapture({}, {})).catalogue.toolbar, undefined);
});

test('SDS declares a visible Timeslots lane when the first indexed block arrives', async (t) => {
  const { openSource } = require('..');
  const { root, project } = await fixture(t, [{ ...fields, blocks: [] }]);
  const events = [];
  const live = await openSource({ path: project, label: 'demo' }, { notify: event => events.push(event) });
  t.after(() => live.dispose());

  const file = path.join(root, 'Sensor.demo.sds');
  const [scope] = live.catalogue().rangeScopes;
  const request = { start: 0, end: 1, t0: 0, dt: 1, width: 1, includeTimeSlots: true };
  assert.equal(scope.infoLane, undefined);
  assert.equal(scope.blockTimeSlots, true);
  assert.deepEqual(live.ranges(scope.id, request), []);

  await fs.appendFile(file, block(100, []));
  await live.reload();
  const [ready] = live.catalogue().rangeScopes;
  assert.equal(ready.id, scope.id);
  assert.equal(ready.blockTimeSlots, true);
  assert.deepEqual(ready.infoLane?.rangeTypes, [0x17]);
  assert.deepEqual(live.ranges(scope.id, request),
    [{ x1: 0, x2: 0, what: 0x17 }]);
  assert.ok(events.includes('catalogue'));

  await fs.truncate(file, 0);
  await live.reload();
  assert.deepEqual(live.catalogue().rangeScopes[0], scope);
  assert.deepEqual(live.ranges(scope.id, request), []);
});

test('cached PCM pages return the same XY bytes as offline samples across raster and channel boundaries', async t => {
  for (const bits of [8, 16, 24, 32]) {
    const bytes = bits / 8, amplitude = 2 ** (bits - 1);
    const samples = Buffer.alloc(2067 * 2 * bytes);
    for (let i = 0; i < 2067; i++) {
      for (let channel = 0; channel < 2; channel++) {
        const seed = i * (channel ? 537799 : 100003);
        const signed = i % 32 === 31 ? amplitude - 1 : i % 32 === 0 ? -amplitude : seed % (2 * amplitude) - amplitude;
        const at = (2 * i + channel) * bytes;
        if (bits === 8) samples[at] = signed + 128;
        else samples.writeIntLE(signed, at, bytes);
      }
    }
    const { recording } = await fixture(t, [{
      name: 'Mic',
      yml: `sds: {name: Mic, sample-frequency: 16000, content: [{audio: {format: pcm, bit-depth: ${bits}, channels: 2}}]}`,
      blocks: [block(0, samples), block(150, []), block(160, samples)],
    }]);
    const snapshot = new RecordingSnapshot(await recording.exportCapture());
    for (const { id } of recording.catalogue().signals) {
      const trace = { traceId: 1, graphType: 1, signalId: id, scale: { mode: 'auto' } };
      for (const [t0, dt, width] of [
        [0, 20e6, 16], [60e6 + 0.25, 62_500, 200], [40e6, 2e6, 150],
        [129.1e6, 1e6, 28], [160e6 - 0.25, 110_333.3, 400], [300e6, 1e6, 8], [0, 20e6, 16],
      ]) {
        const req = { sessionId: 1, requestId: 1, viewportRevision: 1, start: t0, end: t0 + dt * width,
          t0, dt, width, traces: [trace] };
        const actual = encodeXY(req, trace, 1, await recording.viewport(trace, req));
        const expected = encodeXY(req, trace, 1, await snapshot.viewport(trace, req));
        assert.deepEqual(actual, expected, `${bits}-bit ${id} at ${t0}, dt ${dt}`);
      }
    }
  }
});

test('per-session field and stream changes atomically merge into project YAML only', async (t) => {
  const {
    root,
    project,
    recording: r,
  } = await fixture(t, [fields], '# keep comment\nsdsio:\n  streams:\n    - name: Sensor\n');
  const before = await fs.readFile(path.join(root, 'Sensor.sds.yml'), 'utf8');
  r.catalogue({ sessionId: 1 });
  r.catalogue({ sessionId: 2 });
  await Promise.all([
    r.saveSelection({ streamId: 'Sensor', fieldName: 'class', visible: false }, { sessionId: 1 }),
    r.saveSelection({ streamId: 'Sensor', visible: false }, { sessionId: 2 }),
  ]);
  const yaml = await fs.readFile(project, 'utf8');
  assert.match(yaml, /# keep comment/);
  assert.deepEqual(parse(yaml).sdsio.streams[0], {
    name: 'Sensor',
    display: 'hide',
    'hide-values': ['class'],
  });
  assert.equal(r.catalogue({ sessionId: 1 }).streams[0].hidden, false);
  assert.equal(r.catalogue({ sessionId: 2 }).streams[0].fields.find((f) => f.name === 'class').hidden, false);
  assert.equal(r.catalogue({ sessionId: 3 }).streams[0].fields.find((f) => f.name === 'class').hidden, true);
  assert.equal(await fs.readFile(path.join(root, 'Sensor.sds.yml'), 'utf8'), before);
});

test('aligns separate rates and wraparound, filters sensor tags and confirms an empty fusion lane', async (t) => {
  const value = '  content: [{value: level, type: uint8_t}]\n';
  const { recording: r, project } = await fixture(
    t,
    [
      { name: 'A', yml: 'sds:\n  name: A\n' + value, blocks: [block(100, [1]), block(130, [2])] },
      { name: 'B', yml: 'sds:\n  name: B\n  tick-frequency: 2000\n' + value, blocks: [block(210, [3])] },
    ],
    undefined,
    { 'A.demo.sds-tag.yml': 'sds-tag:\n  tags: [{timeslot: 125, end-timeslot: 140, value: [gate, open]}]\n' },
  );
  assert.deepEqual(
    (await listRecordings(project)).map(({ label, files }) => [label, files.length]),
    [['demo', 2]],
  );
  assert.equal(r.catalogue().streams[1].start, 5e6);
  assert.deepEqual(r.fit({ streamIds: ['A'] }), { start: 0, end: 40e6 });
  assert.deepEqual(r.fit({ streamIds: ['B'] }), { start: 5e6, end: 5e6 });
  const req = { start: 0, end: 40e6, dt: 1e6, t0: 0, width: 40 };
  assert.equal((await r.viewport({ signalId: '$tags' }, req)).items[0].text, 'gate, open');
  assert.deepEqual(r.ranges(r.tagScope, req), [{ x1: 25, x2: 40, what: 16 }]);
  await r.addTagFile({});
  assert.deepEqual(parse(await fs.readFile(r.tagPath(null), 'utf8')), { 'sds-tag': { tags: [] } });
  const { recording: wrapped } = await fixture(t, [
    { name: 'A', yml: 'sds:\n  name: A\n' + value, blocks: [block(0xfffffffe, [4]), block(1, [5])] },
    { name: 'B', yml: 'sds:\n  name: B\n' + value, blocks: [block(2, [9])] },
  ]);
  assert.deepEqual(wrapped.range(), { start: 0, end: 4e6 });
});

test('seekable RGB565 images are cropped by the exposed pixel columns, and WAV preserves gaps', async (t) => {
  const { recording: r } = await fixture(t, [
    {
      name: 'Mic',
      yml: 'sds:\n  name: Mic\n  sample-frequency: 1000\n  content: [{audio: {format: pcm, bit-depth: 16, channels: 1}}]',
      blocks: [block(0, [1, 0, 2, 0]), block(4, [3, 0])],
    },
    {
      name: 'Cam',
      yml: 'sds:\n  name: Camera\n  sample-frequency: 1000\n  content: [{image: {pixel_format: RGB565, width: 3, height: 1, stride_bytes: 8}}]',
      blocks: [block(0, [0, 248, 224, 7, 31, 0, 0, 0]), block(2, [0, 0, 0, 0, 0, 0, 0, 0])],
    },
  ]);
  const image = r.media({ streamId: 'Cam', time: 0, action: 'image' });
  const png = Buffer.from(image.src.split(',')[1], 'base64');
  assert.equal(png.readUInt32BE(16), 3);
  assert.deepEqual(
    [...inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)))],
    [0, 255, 0, 0, 0, 255, 0, 0, 0, 255],
  );
  const signal = r.catalogue().signals.find((s) => s.graphType === 4);
  const view = await r.viewport(
    { signalId: signal.id, height: 1 },
    { t0: 1e6, dt: 1e6, width: 3, start: 1e6, end: 4e6 },
  );
  assert.deepEqual(
    view.items.map((i) => [i.x, i.width]),
    [
      [0, 1],
      [1, 2],
    ],
  );
  // One display column of the entering frame covers a fraction of its first native pixel.
  const magnifiedTrace = { signalId: signal.id, height: 4, acceptSourceRect: true };
  const enlarged = await r.viewport(magnifiedTrace, { t0: 1e6, dt: 1e6, width: 3 });
  assert.deepEqual(
    enlarged.items.map(({ x, width, height, sourceX, sourceWidth, sourceHeight }) => [
      x,
      width,
      height,
      sourceX,
      sourceWidth,
      sourceHeight,
    ]),
    [
      [0, 1, 4, 0.25, 0.25, 1],
      [1, 2, 4, 0, 0.5, 1],
    ],
  );
  const crop = Buffer.from(enlarged.items[0].src.split(',')[1], 'base64');
  assert.equal(crop.readUInt32BE(16), 1);
  assert.equal(crop.readUInt32BE(20), 1);
  assert.deepEqual([...inflateSync(crop.subarray(41, 41 + crop.readUInt32BE(33)))], [0, 255, 0, 0]);
  const full = await r.viewport(magnifiedTrace, { t0: 2e6, dt: 1e6, width: 20 });
  assert.deepEqual(
    full.items.map(({ width, height, sourceWidth, sourceHeight }) => [
      width,
      height,
      sourceWidth,
      sourceHeight,
    ]),
    [[12, 4, 3, 1]],
  );
  const legacy = await r.viewport({ signalId: signal.id, height: 4 }, { t0: 2e6, dt: 1e6, width: 20 });
  assert.deepEqual(legacy.items.map((i) => [i.width, i.height, i.sourceWidth]), [[3, 1, undefined]]);
  const guarded = await r.viewport({ signalId: signal.id, height: 1, acceptSourceRect: true, filmGuard: 2 },
    { t0: 0, dt: 1e6, width: 3 });
  assert.deepEqual(guarded.items.map((i) => [i.width, i.guardRight]), [[2, 1], [1, 2]]);
  const guardedPng = Buffer.from(guarded.items[0].src.split(',')[1], 'base64');
  assert.deepEqual([...inflateSync(guardedPng.subarray(41, 41 + guardedPng.readUInt32BE(33)))],
    [0, 255, 0, 0, 0, 255, 0, 0, 0, 255]);
  const preview = r.inspect({ streamId: 'Cam', time: 0, previewSize: { width: 1, height: 2 } });
  assert.deepEqual([preview.image.width, preview.image.height, preview.image.time], [1, 1, 0]);
  assert.equal(r.inspect({ streamId: 'Cam', time: 0, includeImage: false }).image, undefined);
  assert.equal(r.inspect({ streamId: 'Cam', time: 0 }).image.width, 3);
  const audio = Buffer.from(
    r.media({ streamId: 'Mic', action: 'audio', time: 0, end: 5e6 }).src.split(',')[1],
    'base64',
  );
  assert.deepEqual([...audio.subarray(44)], [1, 0, 2, 0, 0, 0, 0, 0, 3, 0]);
  t.mock.method(r.streams.get('Mic'), 'audio', () => assert.fail('Waveform export decoded WAV'));
  t.mock.method(r.streams.get('Cam'), 'image', () => assert.fail('Waveform export decoded image'));
  const waveform = await r.exportCapture({ measurementsOnly: true, start: 1e6, end: 4e6 });
  assert.deepEqual(
    waveform.streams.map((s) => s.id),
    ['Mic'],
  );
  assert.deepEqual(
    waveform.streams[0].signals[0].samples.map((p) => p.value),
    [2, 3],
  );
});

test('HTML captures hidden streams, tied observations and all PCM frames outside the current zoom', async (t) => {
  const { recording } = await fixture(t, [fields, {
    name: 'Mic',
    yml: 'sds: {name: Mic, sample-frequency: 1000, content: [{audio: {format: pcm, bit-depth: 8, channels: 1}}]}',
    blocks: [block(100, [150, 151]), block(100, [160, 161, 162, 163]), block(102, [170, 171])],
  }], 'sdsio:\n  streams:\n    - name: Sensor\n      hide-values: [distance]\n    - name: Mic\n      display: hide\n',
  { 'Mic.demo.sds-tag.yml': 'sds-tag: {tags: [{timeslot: 110, value: End}]}' });
  const session = { sessionId: 7 };
  assert.equal(recording.catalogue(session).streams.find((s) => s.id === 'Mic').hidden, true);
  const distance = recording.catalogue(session).signals.find((s) => s.fieldName === 'distance');
  assert.ok(distance.hidden);
  const zoom = { t0: 5e6, start: 5e6, end: 6e6, width: 2, dt: 0.5e6 };
  await recording.viewport({ signalId: distance.id, graphType: 1 }, zoom, session);
  const capture = await recording.exportCapture(zoom, session);
  assert.deepEqual(capture, await recording.exportCapture({}, session));
  assert.deepEqual(capture.streams.map((s) => s.id).sort(), ['Mic', 'Sensor']);
  assert.deepEqual([capture.start, capture.end], [0, 10e6]);
  assert.deepEqual(capture.tags.map((t) => [t.streamId, t.text]), [['Mic', 'End']]);
  const mic = capture.streams.find((s) => s.id === 'Mic');
  const payload = (wav) => [...Buffer.from(wav.src.split(',')[1], 'base64').subarray(44)];
  assert.deepEqual(mic.blocks.map((b) => payload(b.audio)), [[150, 151], [160, 161, 162, 163], [170, 171]]);
  assert.deepEqual(mic.signals[0].samples.map((s) => s.value + 128), [150, 151, 160, 161, 162, 163, 170, 171]);
  const reader = new RecordingSnapshot(capture);
  assert.deepEqual(reader.fields.get(distance.id).samples.map((s) => [s.time, s.rawValue]), [[0, 6], [0, 8], [7e6, 4]]);
  const audio = { streamId: 'Mic', action: 'audio', time: 0, end: 4e6 };
  assert.deepEqual(payload(reader.media(audio)), payload(recording.media(audio)));
  audio.time = 0.75e6;
  assert.deepEqual(payload(reader.media(audio)), payload(recording.media(audio)));
  assert.equal(reader.cursor({ signalId: mic.signals[0].id, time: 3e6 }).value + 128, 171);

  // Legacy reports embedded the already resampled playback segment; tied blocks had no WAV.
  const legacy = structuredClone(capture);
  for (const b of legacy.streams.find(s => s.id === 'Mic').blocks)
    b.audio = recording.media({ streamId: 'Mic', action: 'audio', time: b.time, end: b.end });
  const oldReader = new RecordingSnapshot(legacy);
  assert.deepEqual(payload(oldReader.media({ ...audio, time: 0 })), [160, 162, 170, 171]);
});

test('desktop and report return identical stereo PCM for gaps, seeks and clipped playback', async (t) => {
  for (const bits of [8, 16, 24, 32]) await t.test(bits + '-bit PCM', async t => {
    const align = 2 * bits / 8;
    const frames = [0x10, 0x20, 0x30, 0x40].map(value => Buffer.from(
      Array.from({ length: align }, (_, index) => value + index)));
    const [a, b, c, d] = frames;
    const { recording } = await fixture(t, [{
      name: 'Mic',
      yml: 'sds: {name: Mic, sample-frequency: 1000, content: [{audio: {format: pcm, bit-depth: ' + bits + ', channels: 2}}]}',
      blocks: [block(100, Buffer.concat([a, b])), block(2100, Buffer.concat([c, d])), block(3100, [])],
    }]);
    const capture = structuredClone(await recording.exportCapture());
    const reader = new RecordingSnapshot(capture);
    const silent = count => Buffer.alloc(count * align, bits === 8 ? 0x80 : 0);
    const request = (from, to) => ({ streamId: 'Mic', action: 'audio', time: from * 1e6,
      ...(to === undefined ? {} : { end: to * 1e6 }) });
    for (const [from, to, clippedStart, clippedEnd, expected] of [
      [-2, 1, 0, 1, a],
      [1, 3.1, 1, 3.1, Buffer.concat([b, silent(2)])],
      [10, 1010, 10, 1010, silent(1000)],
      [1500, 1501.1, 1500, 1501.1, silent(2)],
      [1999.5, 2002.1, 1999.5, 2002.1, Buffer.concat([silent(1), c, d])],
      [2000, 2001, 2000, 2001, c],
      [2999, 4000, 2999, 3000, silent(1)],
      [2999, undefined, 2999, 3000, silent(1)],
    ]) {
      const query = request(from, to);
      const live = recording.media(query);
      assert.deepEqual(reader.media(query), live);
      assert.deepEqual([live.start, live.end], [clippedStart * 1e6, clippedEnd * 1e6]);
      const wave = Buffer.from(live.src.split(',')[1], 'base64');
      assert.equal(wave.toString('ascii', 0, 4), 'RIFF');
      assert.equal(wave.readUInt32LE(4), wave.length - 8);
      assert.equal(wave.toString('ascii', 8, 16), 'WAVEfmt ');
      assert.equal(wave.readUInt32LE(16), 16);
      assert.equal(wave.readUInt16LE(20), 1);
      assert.equal(wave.readUInt16LE(22), 2);
      assert.equal(wave.readUInt32LE(24), 1000);
      assert.equal(wave.readUInt32LE(28), 1000 * align);
      assert.equal(wave.readUInt16LE(32), align);
      assert.equal(wave.readUInt16LE(34), bits);
      assert.equal(wave.toString('ascii', 36, 40), 'data');
      assert.equal(wave.readUInt32LE(40), expected.length);
      assert.deepEqual(wave.subarray(44), expected);
    }
    for (const query of [request(-5, 0), request(100, 100), request(3000, 3001)]) {
      assert.equal(recording.media(query), null);
      assert.equal(reader.media(query), null);
    }
    const archive = capture.streams[0].blocks;
    assert.deepEqual(archive.map(block => block.size), [2 * align, 2 * align, 0]);
    assert.deepEqual(archive.slice(0, 2).map(block => Buffer.from(block.audio.src.split(',')[1], 'base64').subarray(44)),
      [Buffer.concat([a, b]), Buffer.concat([c, d])]);
    assert.equal(archive[2].audio, undefined);

    // Third-party captures may omit either catalogue bound; older PCM reports have no frame period.
    const legacy = structuredClone(capture);
    const desc = legacy.catalogue.streams[0];
    delete desc.start;
    delete desc.end;
    delete desc.blockCount;
    delete desc.audio.format;
    for (const block of legacy.streams[0].blocks) if (block.audio) delete block.audio.framePeriod;
    const legacyReader = new RecordingSnapshot(legacy);
    const resolved = legacyReader.catalogue.streams[0];
    assert.deepEqual([resolved.start, resolved.end, resolved.blockCount], [0, 3000e6, 3]);
    assert.deepEqual(legacyReader.fit({ streamIds: ['Mic'] }), { start: 0, end: 3000e6 });
    assert.deepEqual(legacyReader.media(request(-10, 1)), recording.media(request(-10, 1)));
    assert.deepEqual(legacyReader.media(request(1999.5, 2002.1)), recording.media(request(1999.5, 2002.1)));
    assert.deepEqual(legacyReader.media(request(2999)), recording.media(request(2999)));

    // Declared endpoints take precedence independently; no samples are needed to play a silent extent.
    const declared = structuredClone(legacy);
    declared.catalogue.streams[0].start = -10e6;
    assert.deepEqual(new RecordingSnapshot(declared).fit({}), { start: -10e6, end: 3000e6 });
    declared.catalogue.streams[0].end = 5e6;
    declared.streams[0].blocks = [];
    const silentReader = new RecordingSnapshot(declared);
    assert.equal(silentReader.catalogue.streams[0].blockCount, 0);
    assert.deepEqual(silentReader.fit({ streamIds: ['Mic'] }), { start: -10e6, end: 5e6 });
    const gap = silentReader.media(request(-20, 10));
    assert.deepEqual([gap.start, gap.end], [-10e6, 5e6]);
    assert.deepEqual(Buffer.from(gap.src.split(',')[1], 'base64').subarray(44), silent(15));

    const unbounded = structuredClone(legacy);
    unbounded.streams[0].blocks = [];
    const empty = new RecordingSnapshot(unbounded);
    assert.equal(empty.fit({ streamIds: ['Mic'] }), null);
    assert.equal(empty.media(request(0)), null);
  });
});

test('PCM media distinguishes corrupt recorded samples, unsupported formats and legitimate gaps', async (t) => {
  const mic = {
    name: 'Mic',
    yml: 'sds: {name: Mic, sample-frequency: 1000, content: [{audio: {format: pcm, bit-depth: 16, channels: 1}}]}',
    blocks: [block(100, [1, 2, 3, 4]), block(200, [5, 6])],
  };
  const { recording } = await fixture(t, [mic, { ...mic, name: 'Bad', yml: mic.yml.replace('16', '12') },
    { ...mic, name: 'Broken', blocks: [block(100, [1])] }]);
  const request = (streamId, time, end) => ({ action: 'audio', streamId, time, end });
  assert.throws(() => recording.media(request('Bad', 0, 1e6)), { code: 'unsupportedFormat' });
  assert.throws(() => recording.media(request('Broken', 0, 1e6)), { code: 'readFailed' });
  assert.throws(() => recording.media(request('Unknown', 0, 1e6)), { code: 'unknownTarget' });
  const capture = structuredClone(await recording.exportCapture({ streamIds: ['Mic'] }));
  const block0 = capture.streams[0].blocks[0], original = block0.audio;
  const bytes = Buffer.from(original.src.split(',')[1], 'base64');
  const badWave = (change) => {
    const bytesCopy = Buffer.from(bytes);
    change(bytesCopy);
    return { ...original, src: 'data:audio/wav;base64,' + bytesCopy.toString('base64') };
  };
  for (const [audio, code] of [
    [undefined, 'readFailed'], [{ ...original, src: '***' }, 'readFailed'],
    [{ ...original, src: 'data:audio/wav;base64,' + bytes.subarray(0, -1).toString('base64') }, 'readFailed'],
    [{ ...original, framePeriod: undefined, src: recording.media(request('Mic', 0, 1e6)).src }, 'readFailed'],
    [badWave(wave => wave.writeUInt16LE(2, 22)), 'readFailed'],
    [badWave(wave => wave.writeUInt32LE(9999, 40)), 'readFailed'],
    [badWave(wave => wave.writeUInt16LE(3, 20)), 'unsupportedFormat'],
  ]) {
    block0.audio = audio;
    const reader = new RecordingSnapshot(structuredClone(capture));
    assert.throws(() => reader.media(request('Mic', 0, 1e6)), { code, message: /Mic/ });
    assert.deepEqual(reader.media(request('Mic', 10e6, 12e6)), recording.media(request('Mic', 10e6, 12e6)));
  }
  capture.catalogue.streams[0].audio.format = 'alaw';
  assert.throws(() => new RecordingSnapshot(capture).media(request('Mic', 10e6, 12e6)), { code: 'unsupportedFormat' });
  await fs.truncate(recording.streams.get('Mic').descriptor.recording, 8);
  assert.throws(() => recording.media(request('Mic', 0, 1e6)), { code: 'readFailed', message: /Mic/ });
  assert.ok(recording.media(request('Mic', 10e6, 12e6)).src);
});

test('aligned seek at 44.1 kHz preserves each consecutive source frame on both backends', async (t) => {
  const pcm = Buffer.from(Array.from({ length: 160 }, (_, i) => i));
  const { recording } = await fixture(t, [{
    name: 'Mic',
    yml: 'sds: {name: Mic, sample-frequency: 44100, content: [{audio: {bit-depth: 8, channels: 1}}]}',
    blocks: [block(100, pcm)],
  }]);
  const reader = new RecordingSnapshot(await recording.exportCapture());
  const time = 32 * 1e9 / 44100;
  const query = { streamId: 'Mic', action: 'audio', time, end: time + 2.25e6 };
  const live = recording.media(query);
  assert.deepEqual(reader.media(query), live);
  assert.deepEqual(Buffer.from(live.src.split(',')[1], 'base64').subarray(44), pcm.subarray(32, 132));
});

test('SDS export preserves the original value and image payloads and decoding metadata', async (t) => {
  const raw = block(102, [1, 0, 2, 0, 0xaa, 0xbb]);
  const camera = { name: 'Cam', blocks: [raw],
    yml: 'sds: {name: Cam, content: [{image: {pixel_format: RAW10, width: 2, height: 1, stride_bytes: 6}}]}' };
  const { recording } = await fixture(t, [fields, camera]);
  const capture = await recording.exportCapture();
  for (const input of [fields, camera]) {
    const stream = capture.streams.find((s) => s.id === input.name);
    assert.equal(stream.sdsMetadata, input.yml);
    for (const [i, block] of stream.blocks.entries()) {
      assert.equal(block.timeslot, input.blocks[i].readUInt32LE(0));
      assert.deepEqual(Buffer.from(block.sdsPayloadBase64, 'base64'), input.blocks[i].subarray(8));
    }
  }
  assert.equal(capture.streams.find((s) => s.id === 'Cam').blocks[0].frames[0].width, 2);
});

test('full exports identify unreadable recorded streams and scoped exports preserve equal-time blocks', async (t) => {
  const { recording: r } = await fixture(t, [
    { ...fields, blocks: [block(0, [1, 2, 0, 0]), block(0, [7, 2, 2, 0])] },
    {
      name: 'Bad',
      yml: 'sds: {name: Bad, content: [{value: number, type: float}]}',
      blocks: [Buffer.from([1, 2, 3])],
    },
  ]);
  assert.match(r.catalogue().diagnostics[0], /Bad: Truncated/);
  await assert.rejects(r.exportCapture(), { code: 'readFailed', message: /Bad: Truncated/ });
  const capture = await r.exportCapture({ streamIds: ['Sensor'] });
  assert.deepEqual(
    capture.streams[0].blocks.map((b) => b.header.status),
    [1, 7],
  );
  await fs.truncate(r.streams.get('Sensor').descriptor.recording, 8);
  await assert.rejects(r.exportCapture({ streamIds: ['Sensor'] }), { code: 'readFailed', message: /Sensor:.*truncated/ });
});

test('project and individual playback result open the same recorded-input / generated-output set', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sds-playback-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const work = path.join(root, 'data'),
    out = path.join(work, 'results');
  await fs.mkdir(out, { recursive: true });
  const project = path.join(root, 'replay.sdsio.yml');
  await fs.writeFile(
    project,
    'sdsio:\n  workdir: data\n  streams: [{name: In}, {name: Out}]\n  play: [{step: inference, recdir: results, labels: [sample]}]\n',
  );
  for (const name of ['In', 'Out'])
    await fs.writeFile(
      path.join(work, name + '.sds.yml'),
      'sds: {name: ' + name + ', content: [{value: value, type: uint8_t}]}',
    );
  await fs.writeFile(path.join(work, 'In.sample.sds'), block(10, [2]));
  const tagFile = path.join(work, 'In.sample.sds-tag.yml');
  await fs.writeFile(tagFile, 'sds-tag: {tags: [{timeslot: 11, value: input-tag}]}');
  const result = path.join(out, 'Out.sample.p.sds');
  await fs.writeFile(result, block(11, [3]));
  const set = (await listRecordings(project)).find((s) => s.directory === out);
  assert.equal(set.files.length, 2);
  const a = await openRecording(result),
    b = await openRecording({ path: project, label: 'sample', files: set.files });
  t.after(() => a.close());
  t.after(() => b.close());
  assert.equal(a.sourceId, b.sourceId);
  assert.equal((await a.addTagFile({ streamId: 'In' })).file, tagFile);
  assert.deepEqual(
    a.tags.map((t) => t.text),
    ['input-tag'],
  );
  assert.deepEqual(
    a.catalogue().streams.map((s) => [s.id, s.blockCount, s.start]),
    [
      ['In', 1, 0],
      ['Out', 1, 1e6],
    ],
  );
});

test('opening a standalone primary recording isolates it and keeps its origin stable on selection', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sds-standalone-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const id of ['First', 'Other']) {
    await fs.writeFile(path.join(dir, id + '.sample.sds'), block(id === 'First' ? 314 : 123, [0, 2, 0, 0]));
    await fs.writeFile(path.join(dir, id + '.sds.yml'), scalarYml);
  }
  const r = await openRecording(path.join(dir, 'First.sample.sds'));
  t.after(() => r.close());
  assert.deepEqual(
    r.catalogue().streams.map((s) => s.id),
    ['First'],
  );
  assert.deepEqual(r.catalogue().graphTypes, [{ handle: 1, name: 'XyGraph', version: '1.0' }]);
  const { origin } = r.catalogue();
  assert.equal(origin, 314e6);
  assert.deepEqual(await r.saveSelection({ streamId: 'First', visible: false }, { sessionId: 1 }), {
    persisted: false,
  });
  assert.equal(r.catalogue().origin, origin);
  assert.equal(r.catalogue().streams[0].start, 0);
  assert.equal(await fs.readFile(path.join(dir, 'First.sds.yml'), 'utf8'), scalarYml);
});

test('serves completed streams, keeps a common origin and publishes still-indexing streams on completion', async (t) => {
  const { SdsStream } = require('../stream');
  const { openSource } = require('..');
  const generated = await fixture(t, [
    { ...fields, name: 'Ready', blocks: [block(200, [4, 2, 0, 0]), block(202, [])] },
    { ...fields, name: 'Busy', blocks: [block(180, [5, 2, 0, 0])] },
  ]);
  let resume;
  const gate = new Promise((resolve) => {
    resume = resolve;
  });
  const index = SdsStream.prototype.index;
  t.mock.method(SdsStream.prototype, 'index', async function (signal) {
    if (this.id === 'Busy') await gate;
    return index.call(this, signal);
  });
  const events = [];
  const live = await openSource(
    { path: generated.project, label: 'demo' },
    { notify: (e) => events.push(e) },
  );
  t.after(() => {
    resume();
    return live.dispose();
  });
  const first = live.catalogue();
  assert.equal(first.loading, true);
  assert.deepEqual(
    first.streams.map((s) => s.status),
    ['ready', 'loading'],
  );
  assert.deepEqual(first.range, { start: 20e6, end: 22e6 });
  const signalId = first.signals[0].id;
  assert.equal((await live.cursor({ signalId, time: 22e6 })).value, 4);
  assert.deepEqual((await live.inspect({ streamId: 'Ready', time: 22e6 })).header, {});
  resume();
  await live.whenIndexed();
  const complete = live.catalogue();
  assert.equal(complete.loading, false);
  assert.deepEqual(complete.range, { start: 0, end: 22e6 });
  assert.equal(complete.origin, first.origin);
  assert.equal(complete.streams[0].start, first.streams[0].start);
  assert.ok(events.includes('catalogue') && events.includes('data'));
});

test('a changed field catalogue retires its old index only after pinned requests finish', async (t) => {
  const { openSource } = require('..');
  const { project, root } = await fixture(t, [fields]);
  const live = await openSource({ path: project, label: 'demo' });
  t.after(() => live.dispose());
  const cat = live.catalogue(),
    signalId = cat.streams[0].fields[0].signalId,
    sourceId = cat.sourceId;
  const old = live.snapshot();
  const modified = scalarYml.replace('value: status', 'value: phase');
  await fs.writeFile(path.join(root, 'Sensor.sds.yml'), modified);
  // fs.watch events may be delivered in consecutive batches.
  for (let i = 0; i < 80 && live.catalogue().streams[0].fields[0].name !== 'phase'; i++)
    await new Promise((r) => setTimeout(r, 25));
  assert.equal(live.catalogue().streams[0].fields[0].name, 'phase');
  assert.equal(live.catalogue().sourceId, sourceId);
  const reply = await old.viewport({ signalId }, { start: 0, end: 10e6, t0: 0, dt: 1e6, width: 10 });
  assert.equal(reply.points[0].next, 3);
  old.release();
});
