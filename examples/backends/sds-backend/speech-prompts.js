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
const path = require('node:path');

async function readAt(file, size, offset) {
  const bytes = Buffer.alloc(size);
  for (let done = 0; done < size;) {
    const { bytesRead } = await file.read(bytes, done, size - done, offset + done);
    if (!bytesRead) throw Error('Truncated speech fixture');
    done += bytesRead;
  }
  return bytes;
}

async function sessionFor(recording) {
  const file = await fs.open(path.join(path.dirname(recording), 'sessions.tsv'), 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 1024 * 1024) return;
    const [header, ...lines] = (await readAt(file, stat.size, 0)).toString('utf8')
      .replace(/^\uFEFF/, '').split(/\r?\n/);
    const fields = header.split('\t');
    if (new Set(fields).size !== fields.length ||
        !['sds', 'voice', 'prompt_order', 'silence_ms'].every(key => fields.includes(key))) return;
    const name = path.basename(recording);
    const sds = fields.indexOf('sds');
    const matches = lines.map(line => line.split('\t')).filter(row => row[sds] === name);
    if (matches.length !== 1 || matches[0].length !== fields.length) return;
    const value = key => matches[0][fields.indexOf(key)];
    const voice = value('voice'), words = value('prompt_order').trim().split(/\s+/);
    const component = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_'-]*$/u;
    if (!component.test(voice) || !words.every(word => component.test(word)) ||
        !/^\d+(?:\.\d+)?$/.test(value('silence_ms'))) return;
    return { voice, words, silenceMs: Number(value('silence_ms')) };
  } finally {
    await file.close();
  }
}

async function clipFrames(root, voice, word, layout) {
  const clip = await fs.realpath(path.join(root, voice, word, voice + '_nohash_0.wav'));
  if (!clip.startsWith(root + path.sep)) return;
  const file = await fs.open(clip, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 12) return;
    const header = await readAt(file, 12, 0);
    const limit = 8 + header.readUInt32LE(4);
    if (header.toString('latin1', 0, 4) !== 'RIFF' || header.toString('latin1', 8) !== 'WAVE' ||
        limit !== stat.size) return;
    let format = false, frames;
    for (let at = 12; at < limit;) {
      if (at + 8 > limit) return;
      const chunk = await readAt(file, 8, at);
      const id = chunk.toString('latin1', 0, 4), size = chunk.readUInt32LE(4);
      const data = at + 8;
      at = data + size + (size % 2);
      if (at > limit) return;
      if (id === 'fmt ') {
        if (format || size < 16) return;
        const fmt = await readAt(file, 16, data);
        if (fmt.readUInt16LE(0) !== 1 || fmt.readUInt16LE(2) !== layout.audio.channels ||
            fmt.readUInt32LE(4) !== layout.sampleRate || fmt.readUInt16LE(14) !== layout.audio.bitDepth ||
            fmt.readUInt16LE(12) !== layout.recordBytes ||
            fmt.readUInt32LE(8) !== layout.sampleRate * layout.recordBytes) return;
        format = true;
      } else if (id === 'data') {
        if (!format || frames !== undefined || !size || size % layout.recordBytes) return;
        frames = size / layout.recordBytes;
      }
    }
    return frames;
  } finally {
    await file.close();
  }
}

function matchesRecording(stream, frames) {
  const { recordBytes, sampleRate } = stream.layout;
  const atFrame = (time, frame) => Math.abs(time - (stream.start + frame * 1e9 / sampleRate)) < 1;
  let recorded = 0;
  for (const block of stream.blocks) {
    if (block.unreliable || !Number.isSafeInteger(block.count) || block.count < 1 ||
        !atFrame(block.time, recorded)) return false;
    recorded += block.count;
    if (!atFrame(block.end, recorded)) return false;
  }
  const last = stream.blocks.at(-1);
  const padding = recorded - frames;
  if (padding < 0 || padding >= last.count) return false;
  // wav_to_sds pads the last SDS block with zero bytes after the closing silence.
  const offset = last.at + (last.count - padding) * recordBytes;
  for (let n = 0; n < padding * recordBytes; n += 65536) {
    const bytes = stream.readBytes(offset + n, Math.min(65536, padding * recordBytes - n));
    if (bytes.some(byte => byte !== 0)) return false;
  }
  return true;
}

async function readSpeechPrompts(stream, metadir) {
  const { layout } = stream;
  if (!metadir || layout.kind !== 'audio' || layout.audio?.format !== 'pcm' ||
      !Number.isInteger(layout.sampleRate) || layout.sampleRate <= 0 ||
      !Number.isFinite(stream.start) || !stream.blocks.length) return [];
  try {
    const session = await sessionFor(stream.descriptor.recording);
    if (!session) return [];
    const pause = session.silenceMs * layout.sampleRate / 1000;
    if (!Number.isSafeInteger(pause)) return [];
    const root = path.join(await fs.realpath(metadir), 'tts-model-vocab');
    const clips = new Map(), prompts = [];
    const time = frame => stream.start + frame * 1e9 / layout.sampleRate;
    let frame = pause;
    for (const word of session.words) {
      if (!clips.has(word)) clips.set(word, await clipFrames(root, session.voice, word, layout));
      const length = clips.get(word);
      if (!length) return [];
      prompts.push({ time: time(frame), end: time(frame + length), display: word });
      frame += length + pause;
    }
    return matchesRecording(stream, frame) ? prompts : [];
  } catch {
    // The recording also works without the optional session manifest and source clips.
    return [];
  }
}

module.exports = { readSpeechPrompts };
