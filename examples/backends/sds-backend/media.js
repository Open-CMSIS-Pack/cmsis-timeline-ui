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

const { deflateSync } = require('node:zlib');
const { pcmWave } = require('../viewer-backend/pcm');

function integer(value, name) {
  if (!Number.isSafeInteger(value) || value < 1) throw Error('Invalid ' + name);
  return value;
}

function imageLayout(image) {
  const width = integer(image.width, 'image width'),
    height = integer(image.height, 'image height');
  const fmt = image.pixel_format;
  const halves = Math.ceil(width / 2);
  const packed = {
    RAW8: width,
    RAW10: 2 * width,
    RGB565: 2 * width,
    RGB888: 3 * width,
    YUYV: 4 * halves,
    UYVY: 4 * halves,
    YUV444: width * 2,
  };
  const semi = ['NV12', 'NV21', 'NV16', 'NV61'].includes(fmt);
  const verticallySubsampled = ['NV12', 'NV21', 'I420'].includes(fmt);
  const chromaHeight = verticallySubsampled ? Math.ceil(height / 2) : height;
  let required;
  if (Object.hasOwn(packed, fmt)) required = [[packed[fmt], height]];
  else if (semi)
    required = [
      [width, height],
      [2 * halves, chromaHeight],
    ];
  else if (['I420', 'YUV422P', 'YUV444P'].includes(fmt)) {
    const cw = fmt === 'YUV444P' ? width : halves;
    required = [
      [width, height],
      [cw, chromaHeight],
      [cw, chromaHeight],
    ];
  } else throw Error('Unsupported image format ' + fmt);
  let strides;
  if (image.planes) {
    if (image.stride_bytes != null) throw Error('Specify either planes or stride_bytes.');
    strides = image.planes.map((p) => p.stride_bytes);
  } else {
    const stride = integer(image.stride_bytes, 'stride_bytes');
    strides = required.map((_, i) => (i === 0 || semi || fmt === 'YUV444P' ? stride : Math.ceil(stride / 2)));
  }
  if (strides.length !== required.length) throw Error('Incorrect image plane count');
  let frameBytes = 0;
  const planes = required.map(([min, rows], i) => {
    const stride = integer(strides[i], 'plane stride');
    if (stride < min) throw Error('Image row stride is too short.');
    const offset = frameBytes;
    frameBytes += rows * stride;
    return { offset, stride };
  });
  if (frameBytes > 0xffffffff) throw Error('Image exceeds an SDS block.');
  return { width, height, pixelFormat: fmt, planes, frameBytes };
}

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let v = i;
  for (let bit = 0; bit < 8; bit++) v = v & 1 ? 0xedb88320 ^ (v >>> 1) : v >>> 1;
  return v;
});
function pngChunk(type, data) {
  const name = Buffer.from(type),
    out = Buffer.allocUnsafe(data.length + 12);
  out.writeUInt32BE(data.length);
  name.copy(out, 4);
  data.copy(out, 8);
  let crc = 0xffffffff;
  for (const b of out.subarray(4, 8 + data.length)) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 255];
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
  return out;
}

function yuv(y, u, v) {
  const c = Math.max(0, y - 16),
    d = u - 128,
    e = v - 128;
  return [298 * c + 409 * e, 298 * c - 100 * d - 208 * e, 298 * c + 516 * d].map((n) =>
    Math.max(0, Math.min(255, (n + 128) >> 8)),
  );
}

// Read only source scanlines intersecting this viewport thumbnail. The PNG contains exactly the exposed columns.
function renderImage(
  image,
  read,
  outHeight = image.height,
  fullWidth = image.width,
  left = 0,
  width = fullWidth,
  luminanceOnly = false,
) {
  const { pixelFormat: fmt, planes } = image;
  const raw = Buffer.alloc((width * 3 + 1) * outHeight);
  const cache = planes.map(() => ({ row: -1, bytes: null }));
  const row = (plane, y) => {
    const c = cache[plane],
      p = planes[plane];
    if (c.row !== y) {
      c.bytes = read(p.offset + p.stride * y, p.stride);
      c.row = y;
    }
    return c.bytes;
  };
  for (let j = 0; j < outHeight; j++) {
    const y = Math.min(image.height - 1, Math.floor(((j + 0.5) * image.height) / outHeight));
    const bytes = row(0, y);
    let pos = j * (1 + width * 3) + 1;
    for (let i = 0; i < width; i++) {
      const x = Math.min(image.width - 1, Math.floor(((left + i + 0.5) * image.width) / fullWidth));
      let rgb;
      if (fmt === 'RGB888') rgb = bytes.subarray(x * 3, x * 3 + 3);
      else if (fmt === 'RGB565') {
        const n = bytes.readUInt16LE(x * 2);
        rgb = [
          Math.round(((n >>> 11) * 255) / 31),
          Math.round((((n >>> 5) & 63) * 255) / 63),
          Math.round(((n & 31) * 255) / 31),
        ];
      } else if (fmt === 'RAW8' || fmt === 'RAW10') {
        const n = fmt === 'RAW8' ? bytes[x] : (bytes.readUInt16LE(2 * x) & 1023) >>> 2;
        rgb = [n, n, n];
      } else if (fmt === 'YUYV' || fmt === 'UYVY') {
        const base = Math.floor(x / 2) * 4;
        rgb =
          fmt === 'YUYV'
            ? yuv(bytes[base + 2 * (x % 2)], bytes[base + 1], bytes[base + 3])
            : yuv(bytes[base + 1 + 2 * (x % 2)], bytes[base], bytes[base + 2]);
      } else if (fmt === 'YUV444') {
        const n = bytes.readUInt16LE(x * 2);
        rgb = yuv(((n >>> 8) & 15) * 17, ((n >>> 4) & 15) * 17, (n & 15) * 17);
      } else {
        const cy = ['NV12', 'NV21', 'I420'].includes(fmt) ? Math.floor(y / 2) : y;
        const cx = fmt === 'YUV444P' ? x : Math.floor(x / 2),
          uv = row(1, cy);
        if (planes.length === 2) {
          const swap = fmt === 'NV21' || fmt === 'NV61' ? 1 : 0;
          rgb = yuv(bytes[x], uv[cx * 2 + swap], uv[cx * 2 + 1 - swap]);
        } else rgb = yuv(bytes[x], uv[cx], row(2, cy)[cx]);
      }
      raw[pos++] = rgb[0];
      raw[pos++] = rgb[1];
      raw[pos++] = rgb[2];
    }
  }
  if (luminanceOnly) {
    let sum = 0;
    for (let y = 0; y < outHeight; y++) for (let x = 0; x < width; x++) {
      const i = y * (1 + 3 * width) + 1 + 3 * x;
      sum += 0.2126 * raw[i] + 0.7152 * raw[i+1] + 0.0722 * raw[i+2];
    }
    return sum / (width * outHeight);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(outHeight, 4);
  head[8] = 8;
  head[9] = 2;
  const bytes = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', head),
    pngChunk('IDAT', deflateSync(raw, { level: 2 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  return { width, height: outHeight, src: 'data:image/png;base64,' + bytes.toString('base64') };
}

function wav(parameters, bytes) {
  const wave = pcmWave(parameters, bytes.length);
  wave.set(bytes, 44);
  return 'data:audio/wav;base64,' + Buffer.from(wave.buffer).toString('base64');
}
module.exports = { integer, imageLayout, renderImage, wav };
