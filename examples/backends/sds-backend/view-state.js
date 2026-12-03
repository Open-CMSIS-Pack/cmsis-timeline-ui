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
const { updateProjectFile } = require('./project');

function location(source) {
  const comparison = source.kind === 'comparison';
  const first = comparison ? source.sources[0].recording : source;
  const file = (first.projectPath || first.path) + '.view.json';
  const root = path.dirname(file);
  const relative = (name) => path.relative(root, name).split(path.sep).join('/');
  const recording = (s) => [
    relative(s.projectPath || s.path),
    relative(s.directory || path.dirname(s.files?.[0] || s.path)),
    s.label, s.variant || (s.files?.some((f) => f.endsWith('.p.sds')) ? 'playback' : 'recording'),
  ];
  const entry = comparison
    ? ['comparison', ...source.sources.map((s) => [recording(s.recording), s.signalId, s.anchor])]
    : recording(source);
  return { file, key: JSON.stringify(entry), projectSelection: !comparison && !!source.projectPath };
}

function parseViews(content) {
  if (content === undefined) return { version: 1, views: {} };
  const doc = JSON.parse(content);
  if (doc?.version !== 1 || !doc.views || Array.isArray(doc.views) || typeof doc.views !== 'object')
    throw Error('Unsupported SDS Viewer state format');
  return doc;
}

function viewState(value, projectSelection) {
  if (!value || typeof value !== 'object') return;
  const state = {};
  if (value.timelineLayers && typeof value.timelineLayers === 'object' && !Array.isArray(value.timelineLayers))
    state.timelineLayers = Object.fromEntries(Object.entries(value.timelineLayers).filter(([, on]) => typeof on === 'boolean'));
  if (Array.isArray(value.shownViews)) state.shownViews = value.shownViews.filter(id => typeof id === 'string');
  if (Array.isArray(value.timeSlotOverlays))
    state.timeSlotOverlays = value.timeSlotOverlays.filter(id => typeof id === 'string' && id);
  if (typeof value.unit === 'string') {
    state.unit = value.unit;
    if (Number.isFinite(value.start) && Number.isFinite(value.span) && value.span > 0 &&
        Number.isFinite(value.start + value.span))
      Object.assign(state, { start: value.start, span: value.span });
    if (Number.isFinite(value.cursor)) state.cursor = value.cursor;
  }
  if (Number.isFinite(value.scrollTop) && value.scrollTop >= 0) state.scrollTop = value.scrollTop;
  if (typeof value.focus?.stream === 'string') {
    state.focus = { stream: value.focus.stream };
    for (const key of ['signal', 'lane'])
      if (typeof value.focus[key] === 'string') state.focus[key] = value.focus[key];
  }
  if (!projectSelection) {
    for (const name of ['streams', 'signals']) {
      const flags = value[name];
      if (flags && typeof flags === 'object' && !Array.isArray(flags))
        state[name] = Object.fromEntries(Object.entries(flags).filter(([, v]) => typeof v === 'boolean'));
    }
  }
  return state;
}

class ProjectViews {
  constructor(onError) {
    this.onError = onError;
    this.pending = new Map();
    this.writing = Promise.resolve();
    this.warned = new Set();
  }
  warn(file, err) {
    if (this.warned.has(file)) return;
    this.warned.add(file);
    this.onError(file, err);
  }
  read(source) {
    return this.readAt(location(source));
  }
  async readAt({ file, key, projectSelection }) {
    const id = JSON.stringify([file, key]);
    if (this.pending.has(id)) return this.pending.get(id).state;
    await this.writing;
    try {
      const doc = parseViews(await fs.readFile(file, 'utf8'));
      return viewState(doc.views[key], projectSelection);
    } catch (err) {
      if (err.code !== 'ENOENT') this.warn(file, err);
    }
  }
  remember(source, value) {
    this.rememberAt(location(source), value);
  }
  rememberAt({ file, key, projectSelection, createDirectory }, value) {
    const state = viewState(value, projectSelection);
    if (!state) return;
    this.pending.set(JSON.stringify([file, key]), { file, key, state, createDirectory });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 200);
  }
  flush() {
    clearTimeout(this.timer);
    const changes = [...this.pending.values()];
    this.pending.clear();
    for (const { file, key, state, createDirectory } of changes) {
      this.writing = this.writing.then(async () => {
        if (createDirectory) await fs.mkdir(path.dirname(file), { recursive: true });
        await updateProjectFile(file, (content) => {
          const doc = parseViews(content);
          doc.views[key] = state;
          return JSON.stringify(doc, null, 2) + '\n';
        });
      }).catch((err) => this.warn(file, err));
    }
    return this.writing;
  }
}

module.exports = { ProjectViews };
