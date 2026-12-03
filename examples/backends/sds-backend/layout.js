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
const { integer, imageLayout } = require('./media');
const { blockAlign } = require('../viewer-backend/pcm');
const scalar = {
  int8_t: [1, 'readInt8'],
  uint8_t: [1, 'readUInt8'],
  int16_t: [2, 'readInt16LE'],
  uint16_t: [2, 'readUInt16LE'],
  int32_t: [4, 'readInt32LE'],
  uint32_t: [4, 'readUInt32LE'],
  float: [4, 'readFloatLE'],
  double: [8, 'readDoubleLE'],
  int64_t: [8, 'readBigInt64LE'],
  uint64_t: [8, 'readBigUInt64LE'],
};
function rate(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || !Number.isFinite(1e9 / value))
    throw Error('Invalid ' + name);
  return value;
}
function classMap(metadata) {
  const result = new Map();
  for (const item of metadata.classes || []) {
    if (
      !item.class ||
      result.has(item.class) ||
      !item.values ||
      Array.isArray(item.values) ||
      typeof item.values !== 'object'
    )
      throw Error('Invalid or duplicate class ' + item.class);
    const labels = new Map();
    for (const [k, label] of Object.entries(item.values)) {
      if (!/^-?\d+$/.test(k) || typeof label !== 'string') throw Error('Invalid class mapping ' + item.class);
      labels.set(k, label);
    }
    if (!labels.size) throw Error('Empty class ' + item.class);
    result.set(item.class, labels);
  }
  return result;
}
function layout(doc, view) {
  const sds = doc.sds;
  if (!sds || typeof sds.name !== 'string' || !sds.name || !Array.isArray(sds.content) || !sds.content.length)
    throw Error('Invalid SDS stream metadata.');
  const tickRate = rate(sds['tick-frequency'] ?? 1000, 'tick-frequency');
  const sampling = sds['sample-frequency'] ?? sds.frequency;
  const first = sds.content[0];
  const legacyPcm = /^(wav|audio|wave|pcm)$/i.test(view || '') && first.value;
  const sampleRate = first.audio || legacyPcm || sampling == null ? sampling : rate(sampling, 'sample-frequency');
  const result = {
    tickRate,
    sampleRate,
    description: sds.description || '',
    classes: classMap(sds),
    fields: [],
    headerBytes: 0,
  };
  if (first.image) {
    if (sds.header || sds.content.length !== 1) throw Error('Image streams have one image layout.');
    const image = imageLayout(first.image);
    return { ...result, kind: 'image', image, recordBytes: image.frameBytes };
  }
  if (first.audio || legacyPcm) {
    if (sds.header || (!legacyPcm && sds.content.length !== 1))
      throw Object.assign(new Error('Invalid PCM metadata.'), { code: 'unsupportedFormat' });
    const legacyBits = { uint8_t: 8, int16_t: 16, int32_t: 32 };
    if (
      legacyPcm &&
      sds.content.some((f) => f.type !== first.type || (f['dim-x'] ?? 1) !== 1 || (f['dim-y'] ?? 1) !== 1)
    )
      throw Object.assign(new Error('Invalid legacy PCM channel layout.'), { code: 'unsupportedFormat' });
    const a = first.audio || {
      format: 'pcm',
      'bit-depth': legacyBits[first.type],
      channels: sds.content.length,
    };
    const channels = a.channels, bitDepth = a['bit-depth'];
    const audio = { channels, bitDepth, format: a.format === undefined ? 'pcm' : a.format, sampleRate };
    const recordBytes = blockAlign(audio);
    for (let i = 0; i < channels; i++)
      result.fields.push({
        name: legacyPcm ? sds.content[i].value : 'Channel ' + (i + 1),
        section: 'content',
        channel: i,
        unit: '',
        count: 1,
      });
    return { ...result, kind: 'audio', recordBytes, audio };
  }
  for (const section of ['header', 'content']) {
    let byte = 0;
    for (const field of sds[section] || []) {
      const { value: name, type } = field;
      if (
        typeof name !== 'string' ||
        !name ||
        !Object.hasOwn(scalar, type) ||
        result.fields.some((f) => f.name === name)
      )
        throw Error('Unsupported or duplicate field ' + name + ' (' + type + ').');
      const [bytes, reader] = scalar[type];
      const nx = integer(field['dim-x'] ?? 1, 'dim-x'),
        ny = integer(field['dim-y'] ?? 1, 'dim-y');
      const count = nx * ny,
        scale = field.scale ?? 1,
        offset = field.offset ?? 0;
      if (
        !Number.isFinite(scale) ||
        !Number.isFinite(offset) ||
        !Number.isSafeInteger(count) ||
        bytes * count + byte > 0xffffffff
      )
        throw Error('Invalid field layout for ' + name);
      if (field.class && (!result.classes.has(field.class) || !/int/.test(type)))
        throw Error('Invalid class reference ' + field.class);
      result.fields.push({
        name,
        section,
        unit: field.unit || '',
        type,
        byte,
        bytes,
        count,
        nx,
        ny,
        scale,
        offset,
        reader,
        className: field.class,
      });
      byte += bytes * count;
    }
    if (section === 'header') result.headerBytes = byte;
    else result.recordBytes = byte;
  }
  if (!result.recordBytes) throw Error('Empty SDS record layout.');
  return { ...result, kind: 'values' };
}
function decoded(layout, field, bytes, at, display = false) {
  if (layout.kind === 'audio') {
    const size = layout.audio.bitDepth / 8,
      offs = at + field.channel * size;
    return size === 1 ? bytes[offs] - 128 : bytes.readIntLE(offs, size);
  }
  function item(n) {
    const raw = bytes[field.reader](at + field.byte + field.bytes * n);
    if (display === 'raw') return typeof raw === 'bigint' ? raw.toString() : raw;
    if (field.className)
      return display
        ? String(raw) + ' (' + (layout.classes.get(field.className).get(String(raw)) ?? '?') + ')'
        : Number(raw);
    if (typeof raw === 'bigint' && display && field.scale === 1 && field.offset === 0) return raw.toString();
    const value = Number(raw) * field.scale + field.offset;
    return Number.isFinite(value) ? value : display ? String(value) : null;
  }
  if (field.count === 1) return item(0);
  const values = Array.from({ length: field.count }, (_, i) => item(i));
  if (field.ny === 1) return values;
  return Array.from({ length: field.ny }, (_, i) => values.slice(i * field.nx, (i + 1) * field.nx));
}
module.exports = { layout, decoded };
