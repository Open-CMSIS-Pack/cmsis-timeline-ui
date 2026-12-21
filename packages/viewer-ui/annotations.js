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

// Resolve intervals on the shared recording clock. Never change the owner's raw tick values.
function annotations(streams, presentation = {}) {
  const lanes = new Map(), warnings = new Set();
  const rates = new Set(streams.map(s => s.tickFrequency || 1000));
  const names = streams.map(s => s.label || s.id).join(', ');
  if (rates.size > 1) warnings.add(names + ': different tick frequencies. Check clock synchronization.');
  for (const stream of streams) {
    for (const id of stream.asynchronousWith || []) {
      const other = streams.find(s => s.id === id);
      if (other) warnings.add(stream.label + ' and ' + other.label +
        ': no matching timeslots. Check whether the streams are intentionally asynchronous.');
    }
  }
  const timed = streams.filter(s => Number.isFinite(s.start) && Number.isFinite(s.end));
  if (timed.length > 1 && Math.max(...timed.map(s => s.start)) > Math.min(...timed.map(s => s.end)))
    warnings.add(names + ': ranges do not overlap. Check the recording label and clock origins.');

  function resolve(lane, owners, scope) {
    if (!lane) return;
    if (lane.warning) warnings.add(lane.warning);
    const rate = owners[0]?.tickFrequency || 1000;
    const classes = new Map();
    for (const owner of owners) for (const def of owner.classes || []) {
      const previous = classes.get(def.name);
      if (previous && (previous.selection !== def.selection || JSON.stringify(previous.values) !== JSON.stringify(def.values))) {
        warnings.add(scope + ': conflicting class ' + def.name + '. Use identical mappings and selection.');
        classes.set(def.name, null);
      } else if (!classes.has(def.name)) classes.set(def.name, def);
    }
    const active = new Map();
    const result = [];
    for (const tag of [...lane.tags].sort((a,b) => a.tick - b.tick)) {
      const time = tag.tick / rate;
      const item = { time, text: tag.value, end: tag.end === undefined ? undefined : tag.end / rate };
      const target = scope + ' at tick ' + tag.tick;
      if (!owners.some(s => s.start <= time && s.end >= (item.end ?? time)))
        warnings.add(target + ': tag outside recording. Check its scope and timeslots.');
      if (tag.className) {
        const def = classes.get(tag.className);
        if (!def) warnings.add(target + ': check class definition for ' + tag.className + '.');
        else {
          const values = Object.values(def.values);
          if (tag.labels.some(label => !values.includes(label)))
            warnings.add(target + ': check label against ' + def.name + '.');
          if (def.selection === 'one-of') {
            if (tag.labels.length !== 1) warnings.add(target + ': select one label for ' + def.name + '.');
            const prior = active.get(def.name);
            if (prior) prior.end = Math.min(prior.end, time);
            item.end ??= Math.max(time, ...owners.map(s => s.end ?? time));
            active.set(def.name, item);
          }
        }
      }
      result.push(item);
    }
    return result;
  }

  for (const s of streams) {
    const lane = resolve(presentation.streams?.[s.id]?.lane, [s], s.label || s.id);
    if (lane) lanes.set(s.id, lane);
  }
  const global = rates.size === 1 ? resolve(presentation.global, streams, 'Global tags') : undefined;
  return { lanes, global, warnings: [...warnings] };
}

function drawAnnotations(ctx, items, start, dt, w, h, palette) {
  ctx.save();
  ctx.fillStyle = palette.text;
  let labelEnd = 0;
  for (const {time, end, text} of items) {
    const x = (time - start) / dt;
    if (x > w) break;
    const right = ((end ?? time) - start) / dt;
    if (right < 0) continue;
    if (end === undefined) ctx.fillText('◆', x - 5, h / 2 + 4);
    else {
      ctx.globalAlpha = 0.24;
      ctx.fillRect(Math.max(0, x), 1, Math.max(1, Math.min(w, right) - Math.max(0, x)), h - 2);
      ctx.globalAlpha = 1;
    }
    const labelX = Math.max(labelEnd, Math.max(0, x) + (end === undefined ? 7 : 3));
    ctx.fillText(text, labelX, h / 2 + 4);
    labelEnd = labelX + ctx.measureText(text).width + 8;
  }
  ctx.restore();
}

module.exports = { annotations, drawAnnotations };
