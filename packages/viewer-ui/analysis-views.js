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

const definitions = new Map(),
  listeners = new Set();
const vectorViewId = 'gyro-vector';
function registerView(def) {
  if (
    def?.version !== 1 ||
    typeof def.id !== 'string' ||
    !def.id ||
    !def.label ||
    !['signal', 'group'].includes(def.placement) ||
    typeof def.match !== 'function' ||
    typeof def.draw !== 'function' ||
    (def.spacing !== undefined && (!Number.isInteger(def.spacing) || def.spacing < 8 || def.spacing > 512))
  )
    throw Error('Expected a v1 view with id, label, placement, match and draw');
  if (definitions.has(def.id)) throw Error('Duplicate view ID: ' + def.id);
  definitions.set(def.id, def);
  for (const update of listeners) update();
  return {
    dispose() {
      if (definitions.get(def.id) !== def) return;
      definitions.delete(def.id);
      for (const update of listeners) update();
    },
  };
}

function presentations(catalogue, onError, focused) {
  const result = new Map();
  const graphNames = new Map((catalogue.graphTypes || []).map(({ handle, name }) => [handle, name]));
  const allSignals = catalogue.signals.filter((s) => s.analysis)
    .map((s) => s.label === undefined ? { ...s, label: '' } : s);
  const byId = new Map(allSignals.map((s) => [s.id, s]));
  // A separate window already has a chosen definition and ordered inputs. A
  // custom matcher may need metadata from other signals in the original tree.
  let focusKey;
  if (focused && !byId.has(focused.id)) {
    try {
      focusKey = JSON.parse(focused.id);
    } catch {
      /* Ordinary signal ID. */
    }
  }
  for (const stream of catalogue.streams || []) {
    const signals = allSignals.filter((s) => s.streamId === stream.id);
    for (const def of definitions.values()) {
      const vector = def.id === vectorViewId;
      for (const signal of def.placement === 'group' ? [undefined] : signals) {
        try {
          const parent = signal?.id ?? stream.id;
          const focusedHere =
            Array.isArray(focusKey) &&
            focusKey[0] === 'view' &&
            focusKey[1] === def.id &&
            focusKey[2] === parent;
          if (focused && !focusedHere) continue;
          if (def.id === 'spectrogram' && signal.analysis.kind !== 'luma' &&
              (graphNames.get(signal.graphType) ?? (signal.graphType === 1 ? 'XyGraph' : '')) !== 'XyGraph')
            continue;
          const inputs = focusedHere && !vector ? focused.inputs : def.match({ stream, signals, signal, allSignals });
          if (vector && (!Array.isArray(inputs) || inputs.length !== 3 ||
              !inputs.every(id => byId.get(id)?.streamId === stream.id)))
            continue;
          if (!inputs?.length) continue;
          if (
            !Array.isArray(inputs) ||
            inputs.length > 8 ||
            new Set(inputs).size !== inputs.length ||
            inputs.some((id) => !byId.has(id)) ||
            !inputs.some((id) => byId.get(id)?.streamId === stream.id) ||
            (signal && inputs[0] !== signal.id)
          )
            throw Error('Invalid view inputs');
          const id = JSON.stringify(['view', def.id, parent, ...inputs]);
          if (focusedHere && id !== focused.id) continue;
          result.set(id, {
            id,
            parent,
            streamId: stream.id,
            label: vector ? stream.vector3D.label || def.label : def.label,
            placement: def.placement,
            view: def.id,
            inputs,
            graphType: def.id === 'spectrogram' ? 5 : vector ? 6 : 7,
            rangeScopeIds: [...new Set(inputs.flatMap((i) => byId.get(i).rangeScopeIds || []))],
          });
        } catch (err) {
          onError?.(def.label + ': ' + err.message);
        }
      }
    }
  }
  return result;
}

function decodeSpectrum(block, v, offset) {
  if (offset < 60) throw Error('Truncated spectrogram header');
  block.rate = v.getFloat64(48, true);
  block.columns = v.getUint16(56, true);
  block.bins = v.getUint16(58, true);
  if (
    block.columns > 256 ||
    block.bins > 129 ||
    !Number.isFinite(block.rate) ||
    block.rate < 0 ||
    block.columns * block.bins !== v.byteLength - offset
  )
    throw Error('Invalid spectrogram');
  block.pixels = new Uint8Array(v.buffer, v.byteOffset + offset);
  return block;
}

const ramp = [
  [18, 16, 47],
  [48, 43, 116],
  [105, 62, 140],
  [186, 75, 111],
  [240, 141, 75],
  [255, 233, 148],
];
function drawSpectrum({ ctx, block, height, width, toX, palette }) {
  if (!block.columns) {
    ctx.fillStyle = palette.muted;
    ctx.fillText('Insufficient contiguous samples', 5, 14);
    return;
  }
  if (!block.bitmap) {
    const canvas = new OffscreenCanvas(block.columns, block.bins),
      c = canvas.getContext('2d');
    const data = c.createImageData(canvas.width, canvas.height);
    for (let x = 0; x < canvas.width; x++)
      for (let y = 0; y < canvas.height; y++) {
        const value = block.pixels[x * canvas.height + y];
        if (!value) continue;
        const pos = ((value - 1) / 254) * (ramp.length - 1),
          a = Math.floor(pos),
          b = Math.min(a + 1, ramp.length - 1);
        const i = 4 * ((canvas.height - 1 - y) * canvas.width + x);
        for (let j = 0; j < 3; j++) data.data[i + j] = ramp[a][j] + (pos - a) * (ramp[b][j] - ramp[a][j]);
        data.data[i + 3] = 255;
      }
    c.putImageData(data, 0, 0);
    block.bitmap = canvas;
  }
  const left = toX(block.t0),
    end = toX(block.t0 + block.width * block.dt);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(block.bitmap, left, 0, end - left, height);
  ctx.fillStyle = palette.text;
  ctx.fillText(Number((block.rate / 2).toPrecision(4)) + ' Hz', 4, 12);
  ctx.fillText('0 Hz', 4, height - 4);
}

function axes(ctx, x, y, radius, values, max) {
  const project = ([a, b, c]) => [x + radius * 0.8 * (a - b), y + radius * (0.35 * (a + b) - 0.83 * c)];
  const stroke = (v, colour, weight) => {
    const [endX, endY] = project(v);
    ctx.strokeStyle = colour;
    ctx.lineWidth = weight;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(endX, endY);
    ctx.stroke();
    return [endX, endY];
  };
  stroke([1, 0, 0], '#e67676', 1);
  stroke([0, 1, 0], '#72bc8a', 1);
  stroke([0, 0, 1], '#79a9e4', 1);
  const colour = '#edb457';
  const [a, b] = stroke(values.map((v) => v / max), colour, 2);
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.arc(a, b, 2.5, 0, 2 * Math.PI);
  ctx.fill();
}

function drawVector({ ctx, block, width, height, toX, floating, palette, units }) {
  const items = block.items;
  if (!items.length && !block.cursorSample) return;
  const max = Math.max(
    1e-12,
    ...items.map((s) => Math.hypot(...s.values)),
    Math.hypot(...(block.cursorSample?.values || [])),
  );
  if (floating) {
    const chosen = block.cursorSample;
    if (!chosen) return;
    const radius = Math.min(width, height) * 0.38,
      cx = width / 2,
      cy = height / 2;
    axes(ctx, cx, cy, radius, chosen.values, max);
    for (const [label, dx, dy, colour] of [
      ['X', 0.8, 0.35, '#e67676'],
      ['Y', -0.8, 0.35, '#72bc8a'],
      ['Z', 0, -0.83, '#79a9e4'],
    ]) {
      ctx.fillStyle = colour;
      ctx.fillText(label, cx + radius * dx + 3, cy + radius * dy);
    }
    ctx.fillStyle = palette.text;
    ctx.fillText(
      ['X', 'Y', 'Z'].map((v, i) => v + ' ' + Number(chosen.values[i].toPrecision(4))).join('    ') +
        ' ' +
        units[0],
      8,
      height - 9,
    );
  } else {
    const radius = Math.min(height * 0.4, 22);
    for (const p of items) {
      const x = toX(block.t0 + p.x * block.dt);
      if (x >= -radius && x < width + radius) axes(ctx, x, height / 2, radius, p.values, max);
    }
  }
}
registerView({
  version: 1,
  id: 'spectrogram',
  label: 'Spectrogram',
  placement: 'signal',
  match: ({ signal }) => [signal.id],
  draw: drawSpectrum,
});
registerView({
  version: 1,
  id: vectorViewId,
  label: '3D vector',
  placement: 'group',
  spacing: 64,
  match: ({ stream }) => stream.vector3D?.inputs,
  draw: drawVector,
});

module.exports = { definitions, listeners, registerView, presentations, decodeSpectrum };
