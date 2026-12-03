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

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pcmWave } = require('../../viewer-backend/pcm');
const { SdsStream } = require('../stream');
const { readSpeechPrompts } = require('../speech-prompts');

const format = { format: 'pcm', channels: 1, bitDepth: 16, sampleRate: 1000 };
const header = 'sds\tsilence_ms\tvoice\tprompt_order';
const row = 'AudioIn.2.sds\t2\tvoice-b\tone banana';

function clip(frames, audio = format) {
  const wav = Buffer.from(pcmWave(audio, frames * audio.channels * audio.bitDepth / 8));
  // An odd-sized ancillary chunk before fmt exercises RIFF word alignment.
  const chunk = Buffer.from([0x4a, 0x55, 0x4e, 0x4b, 1, 0, 0, 0, 0x61, 0]);
  const data = Buffer.concat([wav.subarray(0, 12), chunk, wav.subarray(12)]);
  data.writeUInt32LE(data.length - 8, 4);
  return data;
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sds-speech-'));
  let stream;
  t.after(async () => {
    stream?.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const metadir = path.join(root, 'metadata'), dir = path.join(root, 'recordings');
  const wordDir = word => path.join(metadir, 'tts-model-vocab', 'voice-b', word);
  const wordFile = word => path.join(wordDir(word), 'voice-b_nohash_0.wav');
  await fs.mkdir(dir);
  for (const [word, frames] of [['one', 2], ['banana', 3]]) {
    await fs.mkdir(wordDir(word), { recursive: true });
    await fs.writeFile(wordFile(word), clip(frames));
  }
  const manifest = path.join(dir, 'sessions.tsv');
  await fs.writeFile(manifest, [header, 'AudioIn.1.sds\t500\tvoice-a\tother words', row, ''].join('\r\n'));
  const metadata = path.join(metadir, 'AudioIn.sds.yml');
  await fs.writeFile(metadata,
    'sds: {name: AudioIn, sample-frequency: 1000, content: [{audio: {bit-depth: 16, channels: 1}}]}');
  const recording = path.join(dir, 'AudioIn.2.sds');
  const blocks = [0, 4, 8].map(tick => {
    const block = Buffer.alloc(16);
    block.writeUInt32LE(tick);
    block.writeUInt32LE(8, 4);
    return block;
  });
  await fs.writeFile(recording, Buffer.concat(blocks));
  stream = new SdsStream({ name: 'AudioIn', recording, metadata });
  stream.prepareIndex();
  await stream.index();
  stream.align(17e6);
  return { stream, metadir, manifest, wordFile, read: () => readSpeechPrompts(stream, metadir) };
}

test('speech cues use the selected session, clip lengths, pauses and aligned audio start', async t => {
  const { stream, read } = await fixture(t);
  const readBytes = t.mock.method(stream, 'readBytes');
  assert.deepEqual(await read(), [
    { time: 19e6, end: 21e6, display: 'one' },
    { time: 23e6, end: 26e6, display: 'banana' },
  ]);
  assert.deepEqual(readBytes.mock.calls.map(call => call.arguments), [[46, 2]]);
});

test('absent, unrelated, ambiguous and unsafe prompt sources yield no cues', async t => {
  const { manifest, read } = await fixture(t);
  for (const lines of [
    [header, row.replace('AudioIn.2.sds', 'Other.2.sds')],
    [header, row, row],
    [header, row.replace('one banana', './one banana')],
    [header, row.replace('one banana', 'one absent')],
    [header, row.replace('\t2\t', '\t0.1\t')],
    [header.replace('prompt_order', 'sds'), row],
  ]) {
    await fs.writeFile(manifest, lines.join('\n'));
    assert.deepEqual(await read(), [], lines.join('\n'));
  }
  await fs.unlink(manifest);
  assert.deepEqual(await read(), []);
});

test('a WAV must have complete chunks, matching PCM format and whole frames', async t => {
  const { wordFile, read } = await fixture(t);
  const shortFormat = clip(3);
  shortFormat.writeUInt32LE(12, 26);
  const partialFrame = clip(3);
  partialFrame.writeUInt32LE(5, 50);
  const brokenChunk = clip(3);
  brokenChunk.writeUInt32LE(7, 50);
  for (const invalid of [clip(3, { ...format, sampleRate: 8000 }), clip(3, { ...format, channels: 2 }),
    shortFormat, partialFrame, brokenChunk, clip(3).subarray(0, 17)]) {
    await fs.writeFile(wordFile('banana'), invalid);
    assert.deepEqual(await read(), []);
  }
});

test('incomplete recordings, gaps and nonzero tail data suppress all cues', async t => {
  const { stream, wordFile, read } = await fixture(t);
  await fs.writeFile(wordFile('banana'), clip(6));
  assert.deepEqual(await read(), []);
  await fs.writeFile(wordFile('banana'), clip(3));
  stream.blocks[1].time++;
  assert.deepEqual(await read(), []);
  stream.blocks[1].time--;
  t.mock.method(stream, 'readBytes', () => Buffer.from([1, 0]));
  assert.deepEqual(await read(), []);
});
